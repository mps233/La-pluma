package scrcpy

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"testing"
)

func TestReadVideoPacketTruncatedLargeHeader(t *testing.T) {
	// 12-byte header claiming 64 MiB payload with 0 payload bytes must return
	// io.ErrUnexpectedEOF without pre-allocating 64 MiB.
	var hdr [12]byte
	binary.BigEndian.PutUint64(hdr[0:8], FlagKeyFrame|1)
	binary.BigEndian.PutUint32(hdr[8:12], 64<<20)
	_, _, _, err := ReadVideoPacket(bytes.NewReader(hdr[:]))
	if !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("err = %v, want io.ErrUnexpectedEOF", err)
	}
}

func TestClampF32NaN(t *testing.T) {
	if got := clampF32(float32(math.NaN()), 0, 1); got != 0 {
		t.Fatalf("clampF32(NaN, 0, 1) = %v, want 0", got)
	}
	if got := clampF32(float32(math.NaN()), -1, 1); got != 0 {
		t.Fatalf("clampF32(NaN, -1, 1) = %v, want 0", got)
	}
}

func FuzzReadVideoHeader(f *testing.F) {
	var valid [16]byte
	binary.BigEndian.PutUint32(valid[0:4], CodecH264)
	binary.BigEndian.PutUint32(valid[4:8], uint32(FlagSession>>32))
	binary.BigEndian.PutUint32(valid[8:12], 1280)
	binary.BigEndian.PutUint32(valid[12:16], 720)
	f.Add(valid[:])
	f.Add([]byte{})
	f.Add([]byte{0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0})

	f.Fuzz(func(t *testing.T, data []byte) {
		_, _ = ReadVideoHeader(bytes.NewReader(data))
	})
}

func FuzzReadVideoPacket(f *testing.F) {
	pkt := make([]byte, 16)
	binary.BigEndian.PutUint64(pkt[0:8], FlagKeyFrame|1234)
	binary.BigEndian.PutUint32(pkt[8:12], 4)
	copy(pkt[12:], []byte{1, 2, 3, 4})
	f.Add(pkt)
	f.Add([]byte{0x80, 0, 0, 1, 0, 0, 4, 0x38, 0, 0, 7, 0x80})

	f.Fuzz(func(t *testing.T, data []byte) {
		_, _, _, _ = ReadVideoPacket(bytes.NewReader(data))
	})
}

func BenchmarkReadVideoPacket_32KB(b *testing.B) {
	payload := bytes.Repeat([]byte{0x65}, 32*1024)
	pkt := make([]byte, 12+len(payload))
	binary.BigEndian.PutUint64(pkt[0:8], FlagKeyFrame|99999)
	binary.BigEndian.PutUint32(pkt[8:12], uint32(len(payload)))
	copy(pkt[12:], payload)
	r := bytes.NewReader(pkt)
	b.SetBytes(int64(len(payload)))
	b.ResetTimer()
	for b.Loop() {
		r.Reset(pkt)
		_, _, _, err := ReadVideoPacket(r)
		if err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkSessionReadVideoPacket_128KB(b *testing.B) {
	payload := bytes.Repeat([]byte{0x65}, 128*1024)
	pkt := make([]byte, 12+len(payload))
	binary.BigEndian.PutUint64(pkt[0:8], FlagKeyFrame|99999)
	binary.BigEndian.PutUint32(pkt[8:12], uint32(len(payload)))
	copy(pkt[12:], payload)
	r := bytes.NewReader(pkt)
	br := bufio.NewReaderSize(r, len(pkt))
	session := &Session{video: br}
	b.SetBytes(int64(len(payload)))
	b.ResetTimer()
	for b.Loop() {
		r.Reset(pkt)
		br.Reset(r)
		_, _, err := session.ReadVideoPacket()
		if err != nil {
			b.Fatal(err)
		}
	}
}
