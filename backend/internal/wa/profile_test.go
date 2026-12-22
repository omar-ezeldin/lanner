package wa

import (
	"context"
	"errors"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"

	"github.com/omar-ezeldin/lanner/backend/internal/domain"
)

func TestWhatWasNotSaved(t *testing.T) {
	refused := types.GraphQLErrors{{Extensions: types.GraphQLErrorExtensions{ErrorCode: 400}, Message: "somebody's words"}}
	for want, err := range map[string]error{
		"Your name is saved. Your About wasn’t saved. Try again. (WhatsApp said no: 400)": errors.Join(errors.New("graphql error"), refused),
		"Your name is saved. Your About wasn’t saved. Try again. (no answer in time)":     context.DeadlineExceeded,
		"Your name is saved. Your About wasn’t saved. Try again.":                         errors.New("something else"),
		"That was too often. Try again in a while.":                                       whatsmeow.ErrIQRateOverLimit,
	} {
		var got *domain.TransportError
		if !errors.As(notSaved("About", "Your name is saved. ", err), &got) || got.Message != want || strings.Contains(got.Message, "words") {
			t.Errorf("%v, want %q", got, want)
		}
	}
}

type fuller struct {
	Phone
	asked []string
}

func (f *fuller) IsConnected() bool { return true }
func (f *fuller) Channel(_ context.Context, id string) (domain.Channel, error) {
	f.asked = append(f.asked, id)
	return domain.Channel{ID: id, Name: "N", Followers: 1200}, nil
}
func (f *fuller) ChannelPosts(context.Context, string, int, int) ([]domain.ChannelPost, error) {
	return nil, nil
}

// The list of channels leaves out how many follow one: that isn't nobody.
func TestFollowersThatWereLeftOut(t *testing.T) {
	m, acc, a := linkedPhone(t)
	f := &fuller{Phone: a}
	list := []domain.Channel{{ID: "1@newsletter", Name: "N"}}
	if err := acc.store.PutChannels(list); err != nil {
		t.Fatal(err)
	}
	m.fillChannels(acc, f)
	check := func() {
		t.Helper()
		if all, err := acc.store.Channels(); err != nil || len(all) != 1 || all[0].Followers != 1200 {
			t.Fatalf("%+v %v", all, err)
		}
	}
	check()
	// Asked for the list again, without the number: it stays
	if err := acc.store.PutChannels(list); err != nil {
		t.Fatal(err)
	}
	check()
	if len(f.asked) != 1 {
		t.Error("asked", f.asked)
	}
}
