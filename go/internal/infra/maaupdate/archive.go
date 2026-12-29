package maaupdate

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

const (
	maxArchiveFileBytes = 512 * 1024 * 1024
	maxArchiveEntries   = 50000
)

func safeJoin(root, rel string) (string, error) {
	cleanRoot := filepath.Clean(root)
	cleanRel := filepath.Clean(strings.ReplaceAll(rel, "\\", "/"))
	if cleanRel == "." || cleanRel == "" {
		return cleanRoot, nil
	}
	if filepath.IsAbs(cleanRel) || strings.HasPrefix(cleanRel, ".."+string(os.PathSeparator)) || cleanRel == ".." {
		return "", fmt.Errorf("maaupdate: archive path traversal rejected: %q", rel)
	}
	target := filepath.Join(cleanRoot, cleanRel)
	relCheck, err := filepath.Rel(cleanRoot, target)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(os.PathSeparator)) {
		return "", fmt.Errorf("maaupdate: archive path escapes destination: %q", rel)
	}
	return target, nil
}

func extractArchive(archivePath, destDir string) error {
	lower := strings.ToLower(archivePath)
	switch {
	case strings.HasSuffix(lower, ".zip"):
		return extractZip(archivePath, destDir)
	case strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz"):
		return extractTarGz(archivePath, destDir)
	default:
		// Sniff magic bytes when filename has no extension (e.g. temp download).
		f, err := os.Open(archivePath)
		if err != nil {
			return err
		}
		var magic [4]byte
		_, _ = io.ReadFull(f, magic[:])
		_ = f.Close()
		if magic[0] == 'P' && magic[1] == 'K' {
			return extractZip(archivePath, destDir)
		}
		if magic[0] == 0x1f && magic[1] == 0x8b {
			return extractTarGz(archivePath, destDir)
		}
		return fmt.Errorf("maaupdate: unsupported archive format: %s", filepath.Base(archivePath))
	}
}

func extractZip(archivePath, destDir string) error {
	r, err := zip.OpenReader(archivePath)
	if err != nil {
		return fmt.Errorf("maaupdate: open zip: %w", err)
	}
	defer r.Close()

	if len(r.File) > maxArchiveEntries {
		return fmt.Errorf("maaupdate: zip has too many entries (%d)", len(r.File))
	}
	for _, f := range r.File {
		target, err := safeJoin(destDir, f.Name)
		if err != nil {
			return err
		}
		mode := f.Mode()
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if mode&os.ModeSymlink != 0 {
			rc, err := f.Open()
			if err != nil {
				return err
			}
			linkBytes, readErr := io.ReadAll(io.LimitReader(rc, 4096))
			_ = rc.Close()
			if readErr != nil {
				return readErr
			}
			if err := createSafeSymlink(destDir, target, string(linkBytes)); err != nil {
				return err
			}
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		perm := mode.Perm()
		if perm == 0 {
			perm = 0o644
		}
		err = writeFileStream(target, rc, perm)
		_ = rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func extractTarGz(archivePath, destDir string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return fmt.Errorf("maaupdate: open tar.gz: %w", err)
	}
	defer f.Close()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("maaupdate: gzip reader: %w", err)
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	entries := 0
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return fmt.Errorf("maaupdate: read tar: %w", err)
		}
		entries++
		if entries > maxArchiveEntries {
			return fmt.Errorf("maaupdate: tar exceeds %d entries", maxArchiveEntries)
		}
		target, err := safeJoin(destDir, hdr.Name)
		if err != nil {
			return err
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg, tar.TypeRegA:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			perm := os.FileMode(hdr.Mode).Perm()
			if perm == 0 {
				perm = 0o644
			}
			if err := writeFileStream(target, tr, perm); err != nil {
				return err
			}
		case tar.TypeSymlink:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			if err := createSafeSymlink(destDir, target, hdr.Linkname); err != nil {
				return err
			}
		}
	}
	return nil
}

func createSafeSymlink(destDir, target, linkName string) error {
	if filepath.IsAbs(linkName) {
		return fmt.Errorf("maaupdate: absolute symlink rejected: %q", linkName)
	}
	resolved := filepath.Clean(filepath.Join(filepath.Dir(target), linkName))
	rel, err := filepath.Rel(filepath.Clean(destDir), resolved)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return fmt.Errorf("maaupdate: symlink escapes destination: %q", linkName)
	}
	_ = os.Remove(target)
	return os.Symlink(linkName, target)
}

func writeFileStream(target string, r io.Reader, perm os.FileMode) error {
	if existing, err := os.Lstat(target); err == nil && existing.Mode()&os.ModeSymlink != 0 {
		_ = os.Remove(target)
	}
	out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	n, err := io.Copy(out, io.LimitReader(r, maxArchiveFileBytes+1))
	closeErr := out.Close()
	if err != nil {
		_ = os.Remove(target)
		return err
	}
	if closeErr != nil {
		_ = os.Remove(target)
		return closeErr
	}
	if n > maxArchiveFileBytes {
		_ = os.Remove(target)
		return fmt.Errorf("maaupdate: extracted file exceeds size limit: %s", filepath.Base(target))
	}
	return nil
}

// copyDirMerge recursively copies files from src into dst, overwriting existing files.
func copyDirMerge(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		if rel == "." {
			return os.MkdirAll(dst, 0o755)
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		info, err := os.Lstat(p)
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			link, err := os.Readlink(p)
			if err != nil {
				return err
			}
			return createSafeSymlink(dst, target, link)
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		err = writeFileStream(target, in, info.Mode().Perm())
		_ = in.Close()
		return err
	})
}

// swapDir atomically replaces targetDir with stageDir, rolling back if rename fails.
func swapDir(stageDir, targetDir string) error {
	if err := os.MkdirAll(filepath.Dir(targetDir), 0o755); err != nil {
		return err
	}
	backupDir := targetDir + ".bak"
	_ = os.RemoveAll(backupDir)

	hadTarget := false
	if _, err := os.Stat(targetDir); err == nil {
		if err := os.Rename(targetDir, backupDir); err != nil {
			return fmt.Errorf("maaupdate: backup %s: %w", targetDir, err)
		}
		hadTarget = true
	}
	if err := os.Rename(stageDir, targetDir); err != nil {
		if hadTarget {
			_ = os.Rename(backupDir, targetDir)
		}
		return fmt.Errorf("maaupdate: promote %s: %w", targetDir, err)
	}
	if hadTarget {
		_ = os.RemoveAll(backupDir)
	}
	return nil
}

// unwrapSingleTopDir returns the nested single directory if dir contains only one subdirectory.
func unwrapSingleTopDir(dir string) string {
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || !entries[0].IsDir() {
		return dir
	}
	return filepath.Join(dir, entries[0].Name())
}
