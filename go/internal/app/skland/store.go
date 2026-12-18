package skland

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/mps233/la-pluma/go/internal/config"
	"github.com/mps233/la-pluma/go/internal/util/jsonstore"
)

const (
	credentialsVersion = 1
	vaultVersion       = 2
)

type encryptedCredentials struct {
	Version int    `json:"version"`
	Nonce   string `json:"nonce"`
	Data    string `json:"data"`
}

type AccountRecord struct {
	ID          string      `json:"id"`
	Credentials Credentials `json:"credentials"`
}

type AccountVault struct {
	ActiveID string          `json:"activeId"`
	Accounts []AccountRecord `json:"accounts"`
}

func (v *AccountVault) Normalize() {
	if len(v.Accounts) == 0 {
		v.ActiveID = ""
		return
	}
	for i := range v.Accounts {
		if strings.TrimSpace(v.Accounts[i].ID) == "" {
			v.Accounts[i].ID = deriveLegacyAccountID(v.Accounts[i].Credentials)
		}
	}
	for _, acc := range v.Accounts {
		if acc.ID == v.ActiveID {
			return
		}
	}
	v.ActiveID = v.Accounts[0].ID
}

func (v *AccountVault) Active() (AccountRecord, bool) {
	v.Normalize()
	for _, acc := range v.Accounts {
		if acc.ID == v.ActiveID {
			return acc, true
		}
	}
	return AccountRecord{}, false
}

type Store struct {
	paths         config.Paths
	mu            *sync.Mutex
	userScope     string
	inheritLegacy bool
}

func NewStore(paths config.Paths) *Store {
	return &Store{paths: paths, mu: &sync.Mutex{}, inheritLegacy: true}
}

func (s *Store) ForUser(userID string, inheritLegacy bool) *Store {
	uid := strings.TrimSpace(userID)
	if uid == "" {
		return s
	}
	return &Store{
		paths:         s.paths,
		mu:            s.mu,
		userScope:     sanitizeAccountID(uid),
		inheritLegacy: inheritLegacy,
	}
}

func (s *Store) legacyCredentialsPath() string { return s.paths.UserConfigPath("skland.json") }
func (s *Store) keyPath() string               { return s.paths.UserConfigPath("skland.key") }
func (s *Store) legacySnapshotPath() string    { return s.paths.UserConfigPath("skland-snapshot.json") }
func (s *Store) legacySnapshotsDir() string    { return s.paths.UserConfigPath("skland-snapshots") }

func (s *Store) credentialsPath() string {
	if s.userScope == "" {
		return s.legacyCredentialsPath()
	}
	return s.paths.UserConfigPath(filepath.Join("skland-users", s.userScope, "vault.json"))
}

func (s *Store) snapshotPath() string {
	if s.userScope == "" {
		return s.legacySnapshotPath()
	}
	return s.paths.UserConfigPath(filepath.Join("skland-users", s.userScope, "snapshot.json"))
}

func (s *Store) snapshotsDir() string {
	if s.userScope == "" {
		return s.legacySnapshotsDir()
	}
	return s.paths.UserConfigPath(filepath.Join("skland-users", s.userScope, "snapshots"))
}

func (s *Store) ListUserScopes() []string {
	entries, err := os.ReadDir(s.paths.UserConfigPath("skland-users"))
	if err != nil {
		return nil
	}
	scopes := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		name := strings.TrimSpace(entry.Name())
		if name != "" {
			scopes = append(scopes, name)
		}
	}
	return scopes
}

func (s *Store) accountSnapshotPath(accountID string) string {
	return filepath.Join(s.snapshotsDir(), sanitizeAccountID(accountID)+".json")
}

func (s *Store) loadKey() ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if data, err := os.ReadFile(s.keyPath()); err == nil {
		if len(data) != 32 {
			return nil, errors.New("skland credential key is invalid")
		}
		return data, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := jsonstore.EnsureDir(filepath.Dir(s.keyPath())); err != nil {
		return nil, err
	}
	if err := os.WriteFile(s.keyPath(), key, 0o600); err != nil {
		return nil, err
	}
	return key, nil
}

func (s *Store) gcm() (cipher.AEAD, error) {
	key, err := s.loadKey()
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (s *Store) SaveVault(vault AccountVault) error {
	vault.Normalize()
	if len(vault.Accounts) == 0 {
		return s.ClearCredentials()
	}
	gcm, err := s.gcm()
	if err != nil {
		return err
	}
	plain, err := json.Marshal(vault)
	if err != nil {
		return err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return err
	}
	return jsonstore.Write(s.credentialsPath(), encryptedCredentials{
		Version: vaultVersion,
		Nonce:   base64.StdEncoding.EncodeToString(nonce),
		Data:    base64.StdEncoding.EncodeToString(gcm.Seal(nil, nonce, plain, nil)),
	}, true)
}

func (s *Store) LoadVault() (AccountVault, error) {
	raw, err := os.ReadFile(s.credentialsPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			if s.userScope != "" && s.inheritLegacy {
				raw, err = os.ReadFile(s.legacyCredentialsPath())
				if err != nil {
					if errors.Is(err, os.ErrNotExist) {
						return AccountVault{}, nil
					}
					return AccountVault{}, err
				}
			} else {
				return AccountVault{}, nil
			}
		} else {
			return AccountVault{}, err
		}
	}
	var blob encryptedCredentials
	if err := json.Unmarshal(raw, &blob); err != nil {
		return AccountVault{}, err
	}
	gcm, err := s.gcm()
	if err != nil {
		return AccountVault{}, err
	}
	nonce, err := base64.StdEncoding.DecodeString(blob.Nonce)
	if err != nil {
		return AccountVault{}, err
	}
	sealed, err := base64.StdEncoding.DecodeString(blob.Data)
	if err != nil {
		return AccountVault{}, err
	}
	plain, err := gcm.Open(nil, nonce, sealed, nil)
	if err != nil {
		return AccountVault{}, err
	}
	if blob.Version >= vaultVersion {
		var vault AccountVault
		if err := json.Unmarshal(plain, &vault); err != nil {
			return AccountVault{}, err
		}
		vault.Normalize()
		return vault, nil
	}
	// Transparent migration from v1 single-account credentials.
	var creds Credentials
	if err := json.Unmarshal(plain, &creds); err != nil {
		return AccountVault{}, err
	}
	id := deriveLegacyAccountID(creds)
	vault := AccountVault{
		ActiveID: id,
		Accounts: []AccountRecord{{ID: id, Credentials: creds}},
	}
	return vault, nil
}

// SaveCredentials preserves compatibility with callers expecting single-account semantics.
func (s *Store) SaveCredentials(credentials Credentials) error {
	vault, err := s.LoadVault()
	if err != nil {
		vault = AccountVault{}
	}
	id := deriveLegacyAccountID(credentials)
	if active, ok := vault.Active(); ok {
		id = active.ID
	}
	updated := false
	for i := range vault.Accounts {
		if vault.Accounts[i].ID == id {
			vault.Accounts[i].Credentials = credentials
			updated = true
			break
		}
	}
	if !updated {
		vault.Accounts = append(vault.Accounts, AccountRecord{ID: id, Credentials: credentials})
	}
	vault.ActiveID = id
	return s.SaveVault(vault)
}

func (s *Store) LoadCredentials() (Credentials, bool, error) {
	vault, err := s.LoadVault()
	if err != nil {
		return Credentials{}, false, err
	}
	active, ok := vault.Active()
	if !ok {
		return Credentials{}, false, nil
	}
	return active.Credentials, true, nil
}

func (s *Store) ClearCredentials() error {
	if err := os.Remove(s.credentialsPath()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	_ = os.Remove(s.snapshotPath())
	_ = os.RemoveAll(s.snapshotsDir())
	return nil
}

func (s *Store) SaveAccountSnapshot(accountID string, snapshot Snapshot) error {
	if strings.TrimSpace(accountID) == "" {
		return s.SaveSnapshot(snapshot)
	}
	return jsonstore.Write(s.accountSnapshotPath(accountID), snapshot, true)
}

func (s *Store) LoadAccountSnapshot(accountID string, fallbackUID string) (Snapshot, bool, error) {
	if strings.TrimSpace(accountID) != "" {
		raw, err := os.ReadFile(s.accountSnapshotPath(accountID))
		if err == nil {
			var snap Snapshot
			uErr := json.Unmarshal(raw, &snap)
			return snap, uErr == nil, uErr
		}
		if !errors.Is(err, os.ErrNotExist) {
			return Snapshot{}, false, err
		}
		if s.userScope != "" && s.inheritLegacy {
			legacyPath := filepath.Join(s.legacySnapshotsDir(), sanitizeAccountID(accountID)+".json")
			if raw, lErr := os.ReadFile(legacyPath); lErr == nil {
				var snap Snapshot
				uErr := json.Unmarshal(raw, &snap)
				return snap, uErr == nil, uErr
			}
		}
	}
	if s.userScope != "" && !s.inheritLegacy {
		return Snapshot{}, false, nil
	}
	// Fallback to legacy single snapshot file when migrating an existing install.
	raw, err := os.ReadFile(s.legacySnapshotPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Snapshot{}, false, nil
		}
		return Snapshot{}, false, err
	}
	var snap Snapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return Snapshot{}, false, err
	}
	if fallbackUID != "" && snap.UID != "" && snap.UID != fallbackUID {
		return Snapshot{}, false, nil
	}
	return snap, true, nil
}

func (s *Store) RemoveAccountSnapshot(accountID string) {
	if strings.TrimSpace(accountID) == "" {
		return
	}
	_ = os.Remove(s.accountSnapshotPath(accountID))
}

func (s *Store) SaveSnapshot(snapshot Snapshot) error {
	return jsonstore.Write(s.snapshotPath(), snapshot, true)
}

func (s *Store) LoadSnapshot() (Snapshot, bool, error) {
	raw, err := os.ReadFile(s.snapshotPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Snapshot{}, false, nil
		}
		return Snapshot{}, false, err
	}
	var snap Snapshot
	err = json.Unmarshal(raw, &snap)
	return snap, err == nil, err
}

func newAccountID() string {
	var b [6]byte
	if _, err := io.ReadFull(rand.Reader, b[:]); err == nil {
		return "sk_" + hex.EncodeToString(b[:])
	}
	return "sk_default"
}

func deriveLegacyAccountID(creds Credentials) string {
	seed := strings.TrimSpace(creds.Account)
	if seed == "" {
		seed = strings.TrimSpace(creds.UID)
	}
	if seed == "" {
		seed = strings.TrimSpace(creds.Cred)
	}
	if seed == "" {
		return "sk_default"
	}
	sum := sha256.Sum256([]byte(seed))
	return "sk_" + hex.EncodeToString(sum[:6])
}

func sanitizeAccountID(id string) string {
	var b strings.Builder
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "default"
	}
	return b.String()
}
