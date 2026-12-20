package text

import "testing"

func TestDetectDirection(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "empty", in: "", want: DirLTR},
		{name: "whitespace only", in: "   \t\n", want: DirLTR},
		{name: "numbers and punctuation only", in: "12345 !? 🚀", want: DirLTR},
		{name: "plain english", in: "Hello from Lanner!", want: DirLTR},
		{name: "plain arabic", in: "مرحباً بك في لانر", want: DirRTL},
		{name: "mixed arabic first", in: "تمام يا عمر، الـ PR جاهز", want: DirRTL},
		{name: "mixed english first", in: "Shipped the Arabic renderer 🎉 رائع", want: DirLTR},
		{name: "leading url before arabic", in: "https://lanner.app/docs شوف اللينك ده", want: DirRTL},
		{name: "leading www url before arabic", in: "www.example.com تمام جداً", want: DirRTL},
		{name: "leading mention before arabic", in: "@omar.ezeldin إزيك عامل إيه؟", want: DirRTL},
		{name: "leading emoji and numbers before arabic", in: "🚀 2026 — أهلاً وسهلاً", want: DirRTL},
		{name: "leading standalone at before arabic", in: "@! أهلاً", want: DirRTL},
		{name: "hebrew presentation form", in: "\uFB2Aalom", want: DirRTL},
		{name: "arabic math symbol", in: "\U0001EE00 test", want: DirRTL},
		{name: "url mention english", in: "https://example.com @akram looks great!", want: DirLTR},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := DetectDirection(tc.in); got != tc.want {
				t.Errorf("DetectDirection(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestContainsArabic(t *testing.T) {
	if !ContainsArabic("Hello مرحبا") {
		t.Error("expected Arabic detection to return true")
	}
	if ContainsArabic("Hello world 123") {
		t.Error("expected Arabic detection to return false")
	}
	if ContainsArabic("") {
		t.Error("expected empty string to return false")
	}
}

func TestNormalizeSearchText(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "english lowercase", in: "  Hello Lanner! ", want: "hello lanner!"},
		{name: "arabic harakat", in: "مَرْحَبًا بِكُم", want: "مرحبا بكم"},
		{name: "arabic tatweel", in: "مـــرحـــبـــا", want: "مرحبا"},
		{name: "arabic alef variants", in: "أحمد إبراهيم آدم ٱبن", want: "احمد ابراهيم ادم ابن"},
		{name: "arabic ya and ta marbuta", in: "على مدرسة القراءة", want: "علي مدرسه القراءه"},
		{name: "dagger alef", in: "هٰذا", want: "هذا"},
		{name: "mixed script", in: "تَقْرِيرٌ Q4 — Final Version", want: "تقرير q4 — final version"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := NormalizeSearchText(tc.in); got != tc.want {
				t.Errorf("NormalizeSearchText(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestBuildSnippet(t *testing.T) {
	short := "مرحباً يا عمر"
	if got := BuildSnippet(short, "عمر"); got != short {
		t.Errorf("short snippet = %q, want %q", got, short)
	}

	long := "This is a long opening paragraph discussing many architectural details about SQLite WAL mode, local backups, encryption envelopes, and then finally mentions LannerSearchToken right here followed by a bunch more trailing context to exceed the character threshold cleanly."
	snippet := BuildSnippet(long, "lannersearchtoken")
	if len([]rune(snippet)) == 0 || snippet == long {
		t.Errorf("expected trimmed excerpt, got %q", snippet)
	}
}
