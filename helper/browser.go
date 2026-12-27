package main

/*
#cgo CFLAGS: -mmacosx-version-min=13.0
#cgo LDFLAGS: -mmacosx-version-min=13.0 -framework CoreGraphics -framework CoreFoundation
#include <CoreGraphics/CoreGraphics.h>

typedef struct { int id; double x, w, h; } Win;

static double num(CFDictionaryRef d, CFStringRef k) {
	double v = -1;
	CFNumberRef n = CFDictionaryGetValue(d, k);
	if (n) CFNumberGetValue(n, kCFNumberDoubleType, &v);
	return v;
}

// On-screen, normal-level windows of one process. Needs no Screen Recording permission.
static int windowsOf(int pid, Win *out, int max) {
	CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
	if (!list) return 0;
	int n = 0;
	for (CFIndex i = 0; i < CFArrayGetCount(list) && n < max; i++) {
		CFDictionaryRef d = CFArrayGetValueAtIndex(list, i);
		if ((int)num(d, kCGWindowOwnerPID) != pid || num(d, kCGWindowLayer) != 0) continue;
		CGRect r;
		CFDictionaryRef b = CFDictionaryGetValue(d, kCGWindowBounds);
		if (!b || !CGRectMakeWithDictionaryRepresentation(b, &r)) continue;
		out[n++] = (Win){(int)num(d, kCGWindowNumber), r.origin.x, r.size.width, r.size.height};
	}
	CFRelease(list);
	return n;
}
*/
import "C"

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

type window struct {
	id      int
	x, w, h float64
}

func iinaWindows(pid int) []window {
	var buf [64]C.Win
	n := int(C.windowsOf(C.int(pid), &buf[0], C.int(len(buf))))
	wins := make([]window, n)
	for i := range wins {
		wins[i] = window{int(buf[i].id), float64(buf[i].x), float64(buf[i].w), float64(buf[i].h)}
	}
	return wins
}

// browserWatch tells when the Jellyfin plugin's browser window is on screen.
// macOS hides window titles without Screen Recording permission, so the window is
// recognised by the frame the plugin first opens it with, then followed by its id.
// shortcut: misses it if that frame changes; use a signal from the plugin if it gets one.
type browserWatch struct {
	known   map[int]bool
	checked time.Time
	open    bool
}

func (b *browserWatch) update(wins []window) bool {
	open := false
	for _, w := range wins {
		if w.x == 100 && w.w == 1120 && w.h == 720 {
			b.known[w.id] = true
		}
		open = open || b.known[w.id]
	}
	return open
}

func (b *browserWatch) isOpen() bool {
	if time.Since(b.checked) >= time.Second {
		b.checked = time.Now()
		b.open = b.update(iinaWindows(os.Getppid()))
	}
	return b.open
}

// readBrowseState returns what to show while browsing; inactive when the plugin turned it off.
func readBrowseState(tmpDir string) State {
	var st State
	if raw, err := os.ReadFile(filepath.Join(tmpDir, "browse.json")); err != nil || json.Unmarshal(raw, &st) != nil {
		return State{}
	}
	return st
}
