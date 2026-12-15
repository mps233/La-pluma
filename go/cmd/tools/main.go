// Command tools regenerates the static game data files consumed by La Pluma.
//
// Run it from the go module directory:
//
//	go run ./cmd/tools seed
//	go run ./cmd/tools materials
//
// Both commands support -source (gamedata root URL) and -out (target data
// directory). Tests inject httptest clients.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/mps233/la-pluma/go/internal/app/auth"
	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/infra/gamedata"
)

const defaultOutDir = "resources/seed"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "tools:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		printUsage(os.Stdout)
		return nil
	}
	switch args[0] {
	case "seed":
		return runSeed(args[1:])
	case "materials":
		return runMaterials(args[1:])
	case "reset-password":
		return runResetPassword(args[1:])
	case "help", "-h", "--help":
		printUsage(os.Stdout)
		return nil
	default:
		printUsage(os.Stderr)
		return fmt.Errorf("unknown command %q", args[0])
	}
}

func printUsage(writer *os.File) {
	fmt.Fprintln(writer, `Usage:
  tools seed [-source URL] [-out DIR]
  tools materials [-source URL] [-out DIR]
  tools reset-password -username USER -password NEWPASS [-data-dir DIR]

seed writes stages.json, paradox-operators.json, operator-materials.json and
operator-mastery.json. materials refreshes materials.json and
material-formulas.json. reset-password resets a local La Pluma user's password.

Defaults: -source `+gamedata.DefaultSourceURL+`, -out `+defaultOutDir+`
(run from the go module directory).`)
}

func runSeed(args []string) error {
	flags := flag.NewFlagSet("seed", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	source := flags.String("source", gamedata.DefaultSourceURL, "gamedata root URL")
	outDir := flags.String("out", defaultOutDir, "target data directory")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("seed takes no arguments, got %v", flags.Args())
	}

	client := gamedata.NewClient(gamedata.ClientOptions{BaseURL: *source})
	result, err := gamedata.Seed(context.Background(), client, *outDir)
	if err != nil {
		return err
	}
	for _, path := range result.Paths {
		absolute, absErr := filepath.Abs(path)
		if absErr != nil {
			absolute = path
		}
		fmt.Fprintln(os.Stdout, absolute)
	}
	fmt.Fprintf(os.Stdout, "stages=%d paradox=%d operator-materials=%d operator-mastery=%d skills=%d\n",
		result.StageCount,
		result.ParadoxOperatorCount,
		result.OperatorMaterialsCount,
		result.MasteryOperatorCount,
		result.MasterySkillCount,
	)
	return nil
}

func runMaterials(args []string) error {
	flags := flag.NewFlagSet("materials", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	source := flags.String("source", gamedata.DefaultSourceURL, "gamedata root URL")
	outDir := flags.String("out", defaultOutDir, "target data directory")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("materials takes no arguments, got %v", flags.Args())
	}

	client := gamedata.NewClient(gamedata.ClientOptions{BaseURL: *source})
	result, err := gamedata.RefreshMaterials(context.Background(), client, *outDir)
	if err != nil {
		return err
	}
	fmt.Fprintln(os.Stdout, result.MaterialsPath)
	fmt.Fprintln(os.Stdout, result.FormulasPath)
	fmt.Fprintf(os.Stdout, "materials=%d formulas=%d recipes=%d\n",
		result.MaterialCount,
		result.RecipeCount,
		result.MergedCount,
	)
	return nil
}

func runResetPassword(args []string) error {
	flags := flag.NewFlagSet("reset-password", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	username := flags.String("username", "", "La Pluma username to reset")
	password := flags.String("password", "", "new password (6-128 chars)")
	dataDir := flags.String("data-dir", "", "La Pluma data directory (defaults to desktop user data or ./data)")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if strings.TrimSpace(*username) == "" || *password == "" {
		return fmt.Errorf("reset-password requires -username and -password")
	}
	resolvedDir := strings.TrimSpace(*dataDir)
	if resolvedDir == "" {
		resolvedDir = discoverDataDir()
	}
	svc := auth.NewService(auth.Options{Paths: config.Paths{DataDir: resolvedDir}})
	if err := svc.ResetPasswordByUsername(*username, *password); err != nil {
		return err
	}
	fmt.Fprintf(os.Stdout, "已重置用户 %s 的密码并注销其历史会话（数据目录：%s）\n", strings.TrimSpace(*username), resolvedDir)
	return nil
}

func discoverDataDir() string {
	if envDir := strings.TrimSpace(os.Getenv("LA_PLUMA_DATA_DIR")); envDir != "" {
		return envDir
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		var desktopDir string
		switch runtime.GOOS {
		case "darwin":
			desktopDir = filepath.Join(home, "Library", "Application Support", "La Pluma", "data")
		case "windows":
			if appData := os.Getenv("APPDATA"); appData != "" {
				desktopDir = filepath.Join(appData, "La Pluma", "data")
			}
		default:
			desktopDir = filepath.Join(home, ".config", "La Pluma", "data")
		}
		if desktopDir != "" {
			if info, err := os.Stat(desktopDir); err == nil && info.IsDir() {
				return desktopDir
			}
		}
	}
	return config.DefaultPaths(".").DataDir
}
