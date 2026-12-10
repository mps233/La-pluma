package skland

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/des"
	"crypto/md5"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/mps233/la-pluma/go/internal/infra/httpclient"
)

const (
	sensebotDeviceURL = "https://fp-it.portal101.cn/deviceprofile/v4"
	smOrganization    = "UWXspnCCJN4sfYlNfqps"
	smAppID           = "default"
	smPublicKey       = "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCmxMNr7n8ZeT0tE1R9j/mPixoinPkeM+k4VGIn/s0k7N5rJAfnZ0eMER+QhwFvshzo0LNmeUkpR8uIlU/GEVr8mN28sKmwd2gpygqj0ePnBmOW4v0ZVwbSYK+izkhVFk2V/doLoMbWy6b+UnA8mkjvg0iYWRByfRsK2gdl7llqCwIDAQAB"
)

type browserKV struct {
	Key   string
	Value any
}
type desRule struct {
	Encrypt    bool
	Key        string
	Obfuscated string
}

var (
	browserEnv = []browserKV{
		{"plugins", "MicrosoftEdgePDFPluginPortableDocumentFormatinternal-pdf-viewer1,MicrosoftEdgePDFViewermhjfbmdgcfjbbpaeojofohoefgiehjai1"},
		{"ua", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0"},
		{"canvas", "259ffe69"}, {"timezone", -480}, {"platform", "Win32"},
		{"url", "https://www.skland.com/"}, {"referer", ""}, {"res", "1920_1080_24_1.25"},
		{"clientSize", "0_0_1080_1920_1920_1080_1920_1080"}, {"status", "0011"},
	}
	desRules = map[string]desRule{
		"appId": {true, "uy7mzc4h", "xx"}, "box": {false, "", "jf"}, "canvas": {true, "snrn887t", "yk"},
		"clientSize": {true, "cpmjjgsu", "zx"}, "organization": {true, "78moqjfc", "dp"}, "os": {true, "je6vk6t4", "pj"},
		"platform": {true, "pakxhcd2", "gm"}, "plugins": {true, "v51m3pzl", "kq"}, "pmf": {true, "2mdeslu3", "vw"},
		"protocol": {false, "", "protocol"}, "referer": {true, "y7bmrjlc", "ab"}, "res": {true, "whxqm2a7", "hf"},
		"rtype": {true, "x8o2h2bl", "lo"}, "sdkver": {true, "9q3dcxp2", "sc"}, "status": {true, "2jbrxxw4", "an"},
		"subVersion": {true, "eo3i2puh", "ns"}, "svm": {true, "fzj3kaeh", "qr"}, "time": {true, "q2t3odsk", "nb"},
		"timezone": {true, "1uv05lj5", "as"}, "tn": {true, "x9nzj1bp", "py"}, "trees": {true, "acfs0xo4", "pi"},
		"ua": {true, "k92crp1t", "bj"}, "url": {true, "y95hjkoo", "cf"}, "version": {false, "", "version"}, "vpw": {true, "r9924ab5", "ca"},
	}
)

func sensebotDeviceID(ctx context.Context, httpClient *http.Client) (string, error) {
	if httpClient == nil {
		httpClient = httpclient.New(20 * time.Second)
	}
	uid := newUUID()
	pubKey, err := parseSensebotPublicKey()
	if err != nil {
		return "", err
	}
	encUID, err := rsa.EncryptPKCS1v15(rand.Reader, pubKey, []byte(uid))
	if err != nil {
		return "", err
	}
	gzipped := gzipBytes([]byte(orderedJSON(encryptSensebotTarget(buildSensebotTargetAt(uid, time.Now(), newUUID(), newUUID())))))
	raw, err := json.Marshal(map[string]any{
		"appId": "default", "compress": 2, "data": aesCBCEncryptHex([]byte(md5Hex(uid)[:16]), gzipped),
		"encode": 5, "ep": base64.StdEncoding.EncodeToString(encUID), "organization": smOrganization, "os": "web",
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sensebotDeviceURL, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("sensebot: %w", err)
	}
	defer resp.Body.Close()
	var res struct {
		Code   int `json:"code"`
		Detail struct {
			DeviceID string `json:"deviceId"`
		} `json:"detail"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return "", fmt.Errorf("sensebot decode: %w", err)
	}
	if res.Code != 1100 || res.Detail.DeviceID == "" {
		return "", fmt.Errorf("sensebot rejected device profile (code %d)", res.Code)
	}
	return "B" + res.Detail.DeviceID, nil
}

func parseSensebotPublicKey() (*rsa.PublicKey, error) {
	der, err := base64.StdEncoding.DecodeString(smPublicKey)
	if err != nil {
		return nil, err
	}
	if parsed, err := x509.ParsePKIXPublicKey(der); err == nil {
		if k, ok := parsed.(*rsa.PublicKey); ok {
			return k, nil
		}
	}
	return x509.ParsePKCS1PublicKey(der)
}

func buildSensebotTarget(uid string) []browserKV {
	return buildSensebotTargetAt(uid, time.Now(), newUUID(), newUUID())
}

func buildSensebotTargetAt(uid string, now time.Time, vpw, trees string) []browserKV {
	ms := now.UnixMilli()
	smidPrefix := fmt.Sprintf("%04d%02d%02d%02d%02d%02d%s00", now.Year(), int(now.Month()), now.Day(), now.Hour(), now.Minute(), now.Second(), md5Hex(uid))
	target := append(append([]browserKV(nil), browserEnv...),
		browserKV{"vpw", vpw}, browserKV{"svm", ms}, browserKV{"trees", trees}, browserKV{"pmf", ms},
		browserKV{"protocol", 102}, browserKV{"organization", smOrganization}, browserKV{"appId", smAppID},
		browserKV{"os", "web"}, browserKV{"version", "3.0.0"}, browserKV{"sdkver", "3.0.0"}, browserKV{"box", ""},
		browserKV{"rtype", "all"}, browserKV{"smid", smidPrefix + md5Hex("smsk_web_" + smidPrefix)[:14] + "0"},
		browserKV{"subVersion", "1.0.0"}, browserKV{"time", 0},
	)
	return append(target, browserKV{"tn", sensebotTN(target)})
}

func sensebotTN(target []browserKV) string {
	order := make([]int, len(target))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(i, j int) bool { return target[order[i]].Key < target[order[j]].Key })
	var b strings.Builder
	for _, i := range order {
		switch v := target[i].Value.(type) {
		case int:
			b.WriteString(strconv.Itoa(v * 10000))
		case int64:
			b.WriteString(strconv.FormatInt(v*10000, 10))
		case string:
			b.WriteString(v)
		default:
			b.WriteString(fmt.Sprint(v))
		}
	}
	return md5Hex(b.String())
}

func encryptSensebotTarget(target []browserKV) []browserKV {
	res := make([]browserKV, 0, len(target))
	for _, e := range target {
		rule, ok := desRules[e.Key]
		if !ok {
			res = append(res, e)
		} else if !rule.Encrypt {
			res = append(res, browserKV{rule.Obfuscated, e.Value})
		} else {
			res = append(res, browserKV{rule.Obfuscated, base64.StdEncoding.EncodeToString(desECBEncrypt([]byte(rule.Key), []byte(fmt.Sprint(e.Value))))})
		}
	}
	return res
}

func desECBEncrypt(key, plain []byte) []byte {
	block, err := des.NewCipher(key)
	if err != nil {
		return nil
	}
	data := append(append([]byte{}, plain...), make([]byte, 8)...)
	size := len(data) / 8 * 8
	out := make([]byte, size)
	for i := 0; i < size; i += 8 {
		block.Encrypt(out[i:i+8], data[i:i+8])
	}
	return out
}

func orderedJSON(entries []browserKV) string {
	var b strings.Builder
	b.WriteByte('{')
	for i, e := range entries {
		if i > 0 {
			b.WriteString(", ")
		}
		b.WriteString(pyJSONString(e.Key) + ": ")
		switch v := e.Value.(type) {
		case string:
			b.WriteString(pyJSONString(v))
		case int:
			b.WriteString(strconv.Itoa(v))
		case int64:
			b.WriteString(strconv.FormatInt(v, 10))
		case float64:
			b.WriteString(strconv.FormatFloat(v, 'f', -1, 64))
		case bool:
			b.WriteString(strconv.FormatBool(v))
		default:
			b.WriteString(pyJSONString(fmt.Sprint(v)))
		}
	}
	b.WriteByte('}')
	return b.String()
}

func pyJSONString(v string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}

func gzipBytes(data []byte) []byte {
	var buf bytes.Buffer
	w, err := gzip.NewWriterLevel(&buf, 2)
	if err != nil {
		return nil
	}
	w.Header.ModTime = time.Time{}
	_, _ = w.Write(data)
	_ = w.Close()
	return []byte(base64.StdEncoding.EncodeToString(buf.Bytes()))
}

func aesCBCEncryptHex(key, plain []byte) string {
	block, err := aes.NewCipher(key)
	if err != nil {
		return ""
	}
	data := append(append([]byte{}, plain...), 0)
	for len(data)%aes.BlockSize != 0 {
		data = append(data, 0)
	}
	out := make([]byte, len(data))
	cipher.NewCBCEncrypter(block, []byte("0102030405060708")).CryptBlocks(out, data)
	return hex.EncodeToString(out)
}

func newUUID() string {
	var b [16]byte
	if _, err := io.ReadFull(rand.Reader, b[:]); err != nil {
		return ""
	}
	b[6], b[8] = (b[6]&0x0f)|0x40, (b[8]&0x3f)|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func md5Hex(v string) string {
	sum := md5.Sum([]byte(v))
	return hex.EncodeToString(sum[:])
}
