package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
)

type State struct {
	ClientID          string `json:"clientId"`
	Active            bool   `json:"active"`
	Paused            bool   `json:"paused"`
	UpdatedAt         int64  `json:"updatedAt"`
	Type              int    `json:"type"`
	StatusDisplayType int    `json:"statusDisplayType"`
	Details           string `json:"details"`
	State             string `json:"state"`
	LargeImageKey     string `json:"largeImageKey"`
	LargeImageText    string `json:"largeImageText"`
	SmallImageKey     string `json:"smallImageKey"`
	SmallImageText    string `json:"smallImageText"`
	StartTimestamp    int64  `json:"startTimestamp"`
	EndTimestamp      int64  `json:"endTimestamp"`
}

type discordClient struct {
	conn     net.Conn
	clientID string
	nonce    int64
}

func findDiscordSocket() (net.Conn, error) {
	dirs := []string{}
	seen := map[string]bool{}
	for _, d := range []string{os.Getenv("TMPDIR"), os.TempDir(), "/tmp"} {
		d = strings.TrimRight(d, "/")
		if d != "" && !seen[d] {
			seen[d] = true
			dirs = append(dirs, d)
		}
	}
	for _, dir := range dirs {
		for i := 0; i < 10; i++ {
			sock := filepath.Join(dir, fmt.Sprintf("discord-ipc-%d", i))
			conn, err := net.DialTimeout("unix", sock, 2*time.Second)
			if err == nil {
				return conn, nil
			}
		}
	}
	return nil, errors.New("discord ipc socket not found")
}

func (c *discordClient) connect(clientID string) error {
	c.close()
	conn, err := findDiscordSocket()
	if err != nil {
		return err
	}
	c.conn = conn
	c.clientID = clientID
	if err := c.writeFrame(0, map[string]any{
		"v":         1,
		"client_id": clientID,
	}); err != nil {
		c.close()
		return err
	}
	if _, _, err := c.readFrame(); err != nil {
		c.close()
		return err
	}
	return nil
}

func (c *discordClient) close() {
	if c.conn != nil {
		_ = c.conn.Close()
		c.conn = nil
	}
}

func (c *discordClient) writeFrame(opcode uint32, payload any) error {
	if c.conn == nil {
		return errors.New("not connected")
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	buf := new(bytes.Buffer)
	_ = binary.Write(buf, binary.LittleEndian, opcode)
	_ = binary.Write(buf, binary.LittleEndian, uint32(len(data)))
	buf.Write(data)
	_ = c.conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
	_, err = c.conn.Write(buf.Bytes())
	return err
}

func (c *discordClient) readFrame() (uint32, []byte, error) {
	if c.conn == nil {
		return 0, nil, errors.New("not connected")
	}
	_ = c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	header := make([]byte, 8)
	if _, err := io.ReadFull(c.conn, header); err != nil {
		return 0, nil, err
	}
	opcode := binary.LittleEndian.Uint32(header[0:4])
	length := binary.LittleEndian.Uint32(header[4:8])
	if length > 1<<20 {
		return 0, nil, errors.New("frame too large")
	}
	body := make([]byte, length)
	if _, err := io.ReadFull(c.conn, body); err != nil {
		return 0, nil, err
	}
	return opcode, body, nil
}

func clampDiscordText(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) > 128 {
		s = string(runes[:127]) + "…"
	}
	if len([]rune(s)) < 2 {
		s += " "
	}
	return s
}

func buildActivity(st State) map[string]any {
	if !st.Active {
		return nil
	}
	act := map[string]any{
		"type": st.Type,
	}
	if st.StatusDisplayType == 1 || st.StatusDisplayType == 2 {
		act["status_display_type"] = st.StatusDisplayType
	}
	if d := clampDiscordText(st.Details); d != "" {
		act["details"] = d
	}
	if s := clampDiscordText(st.State); s != "" {
		act["state"] = s
	}
	timestamps := map[string]any{}
	if st.StartTimestamp > 0 {
		timestamps["start"] = st.StartTimestamp
	}
	if st.EndTimestamp > 0 {
		timestamps["end"] = st.EndTimestamp
	}
	if len(timestamps) > 0 {
		act["timestamps"] = timestamps
	}
	assets := map[string]any{}
	if st.LargeImageKey != "" {
		assets["large_image"] = st.LargeImageKey
	}
	if lt := clampDiscordText(st.LargeImageText); lt != "" {
		assets["large_text"] = lt
	}
	if st.SmallImageKey != "" {
		assets["small_image"] = st.SmallImageKey
	}
	if sm := clampDiscordText(st.SmallImageText); sm != "" {
		assets["small_text"] = sm
	}
	if len(assets) > 0 {
		act["assets"] = assets
	}
	return act
}

func (c *discordClient) setActivity(st State) error {
	c.nonce++
	payload := map[string]any{
		"cmd":   "SET_ACTIVITY",
		"nonce": fmt.Sprintf("%d", c.nonce),
		"args": map[string]any{
			"pid":      os.Getpid(),
			"activity": buildActivity(st),
		},
	}
	if err := c.writeFrame(1, payload); err != nil {
		return err
	}
	_, _, err := c.readFrame()
	return err
}

func pickWinner(tmpDir string) (State, bool) {
	entries, err := os.ReadDir(tmpDir)
	if err != nil {
		return State{}, false
	}
	nowMs := time.Now().UnixMilli()
	var active []State
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasPrefix(name, "win-") || !strings.HasSuffix(name, ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(tmpDir, name))
		if err != nil {
			continue
		}
		var st State
		if err := json.Unmarshal(raw, &st); err != nil {
			continue
		}
		if !st.Active {
			continue
		}
		if st.UpdatedAt > 0 && nowMs-st.UpdatedAt > 30000 {
			continue
		}
		active = append(active, st)
	}
	if len(active) == 0 {
		return State{}, false
	}
	sort.Slice(active, func(i, j int) bool {
		if active[i].Paused != active[j].Paused {
			return !active[i].Paused
		}
		return active[i].UpdatedAt > active[j].UpdatedAt
	})
	return active[0], true
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: discord <tmp-dir>")
		os.Exit(1)
	}
	tmpDir := os.Args[1]
	_ = os.MkdirAll(tmpDir, 0755)

	// Single-instance lock so multiple IINA windows share one helper process
	lockPath := filepath.Join(tmpDir, "discord.lock")
	lockFile, err := os.OpenFile(lockPath, os.O_CREATE|os.O_RDWR, 0644)
	if err != nil {
		os.Exit(1)
	}
	defer lockFile.Close()
	if err := syscall.Flock(int(lockFile.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		// Another helper instance is already running
		os.Exit(0)
	}
	defer syscall.Flock(int(lockFile.Fd()), syscall.LOCK_UN)

	statusPath := filepath.Join(tmpDir, "discord.status")
	client := &discordClient{}
	defer func() {
		if client.conn != nil {
			_ = client.setActivity(State{Active: false})
		}
		_ = os.WriteFile(statusPath, []byte("stopped"), 0644)
		client.close()
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	ticker := time.NewTicker(400 * time.Millisecond)
	defer ticker.Stop()

	var lastSent []byte
	var lastReconnect time.Time
	lastStatus := ""
	inactiveSince := time.Time{}
	browser := browserWatch{known: map[int]bool{}}

	emitStatus := func(status string) {
		if status != lastStatus {
			lastStatus = status
			_ = os.WriteFile(statusPath, []byte(status), 0644)
		}
	}

	syncOnce := func() bool {
		st, ok := pickWinner(tmpDir)
		browse := readBrowseState(tmpDir)
		if !ok && browse.Active && browser.isOpen() {
			st, ok = browse, true
		}
		if !ok {
			if client.conn != nil && len(lastSent) > 0 {
				_ = client.setActivity(State{Active: false})
				lastSent = nil
			}
			emitStatus("stopped")
			if inactiveSince.IsZero() {
				inactiveSince = time.Now()
			}
			return browse.Active || time.Since(inactiveSince) < 5*time.Second
		}
		inactiveSince = time.Time{}
		if st.ClientID == "" {
			st.ClientID = "1449523090013818940"
		}
		// Compare activity without UpdatedAt so heartbeats don't spam Discord IPC
		cmp := st
		cmp.UpdatedAt = 0
		encoded, _ := json.Marshal(cmp)

		needConnect := client.conn == nil || client.clientID != st.ClientID
		if !needConnect && bytes.Equal(encoded, lastSent) {
			return true
		}
		if needConnect {
			if time.Since(lastReconnect) < 2*time.Second && client.conn == nil {
				return true
			}
			lastReconnect = time.Now()
			if err := client.connect(st.ClientID); err != nil {
				emitStatus("waiting")
				return true
			}
		}
		if err := client.setActivity(st); err != nil {
			client.close()
			lastSent = nil
			emitStatus("waiting")
			return true
		}
		lastSent = encoded
		emitStatus("connected")
		return true
	}

	syncOnce()
	for {
		select {
		case <-sigCh:
			return
		case <-ticker.C:
			if os.Getppid() == 1 {
				return
			}
			if !syncOnce() {
				return
			}
		}
	}
}
