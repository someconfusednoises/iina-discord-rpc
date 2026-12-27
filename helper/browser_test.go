package main

import "testing"

func TestBrowserWatch(t *testing.T) {
	b := browserWatch{known: map[int]bool{}}
	welcome, video := window{1, 313, 560, 440}, window{2, 375, 720, 540}
	steps := []struct {
		name string
		wins []window
		want bool
	}{
		{"other windows", []window{welcome, video}, false},
		{"opened", []window{welcome, {3, 100, 1120, 720}}, true},
		{"moved and resized", []window{{3, 500, 900, 600}}, true},
		{"closed", []window{video}, false},
		{"opened again where it was left", []window{video, {3, 500, 900, 600}}, true},
	}
	for _, s := range steps {
		if got := b.update(s.wins); got != s.want {
			t.Errorf("%s: got %v, want %v", s.name, got, s.want)
		}
	}
}
