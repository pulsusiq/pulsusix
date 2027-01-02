package prom

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"testing"

	"github.com/digitalis-io/pulsus-dash/server/internal/pulsusdb"
)

// middleCase is shared with client/src/vis/madeUp.test.ts: a board works the middle out itself and must have the same numbers.
// A point is as strconv writes it, or null for none.
const middleCase = "../../../../wire/fixtures/top/middle.json"

type middle struct {
	Series [][]*string `json:"series"`
	P90    []*string   `json:"p90"`
	P10    []*string   `json:"p10"`
}

// aggregated is PromQL's quantile over the values of one step, written as its documentation has it.
func aggregated(q float64, vs []float64) float64 {
	slices.Sort(vs)
	rank := q * float64(len(vs)-1)
	lower := math.Max(0, math.Floor(rank))
	upper := math.Min(float64(len(vs)-1), lower+1)
	w := rank - math.Floor(rank)
	return float64(vs[int(lower)]*(1-w)) + float64(vs[int(upper)]*w)
}

func inText(v float64) *string {
	s := strconv.FormatFloat(v, 'g', -1, 64)
	return &s
}

func madeMiddle() middle {
	r := rand.New(rand.NewPCG(10, 90)) //nolint:gosec // made once, and the same again
	const steps = 40
	var m middle
	at := make([][]float64, steps)
	for i := range 23 {
		s := make([]*string, steps)
		for k := range s {
			switch x := r.IntN(12); {
			case x == 0 || k == 7 && i != 3 || k == 8:
				continue // one value alone at step 7, none at step 8
			case x == 1:
				s[k] = inText(math.NaN())
				continue
			case x < 5:
				at[k] = append(at[k], float64(r.IntN(4)))
			default:
				at[k] = append(at[k], (r.Float64()-0.2)*1e9)
			}
			s[k] = inText(at[k][len(at[k])-1])
		}
		if s[7] == nil && i == 3 {
			s[7], at[7] = inText(5), []float64{5}
		}
		m.Series = append(m.Series, s)
	}
	for _, vs := range at {
		if len(vs) == 0 {
			m.P90, m.P10 = append(m.P90, nil), append(m.P10, nil)
			continue
		}
		m.P90, m.P10 = append(m.P90, inText(aggregated(0.9, vs))), append(m.P10, inText(aggregated(0.1, vs)))
	}
	return m
}

func seriesAt(t *testing.T, i int, points []*string) *pulsusdb.Series {
	t.Helper()
	s := &pulsusdb.Series{Key: uint64(i), Values: make([]float64, len(points)), Present: make([]bool, len(points)), //nolint:gosec // a small number
		Timestamps: make([]int64, len(points)), Labels: []pulsusdb.Label{{Name: "i", Value: strconv.Itoa(i)}}}
	for k, p := range points {
		s.Timestamps[k] = int64(k) * 15_000
		if p == nil {
			continue
		}
		v, err := strconv.ParseFloat(*p, 64)
		if err != nil {
			t.Fatal(err)
		}
		s.Values[k], s.Present[k] = v, true
	}
	return s
}

// unit:top-rest (T07-044): the middle 80 % of the series at each step are between the percentiles that PromQL's quantile has,
// of those with a number there; of fewer than ten series there is none. TOP_CASES=write makes the case anew.
func TestSelectRangeMiddle(t *testing.T) {
	if os.Getenv("TOP_CASES") == "write" {
		b, err := json.Marshal(madeMiddle())
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(middleCase, append(b, '\n'), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(middleCase)
	if err != nil {
		t.Fatal(err)
	}
	var c middle
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	var ss []*pulsusdb.Series
	for i, points := range c.Series {
		ss = append(ss, seriesAt(t, i, points))
	}
	out, n, err := SelectRange(&seriesStream{ss: ss})
	if err != nil || n != len(ss) || Held(out) != len(Sides) {
		t.Fatalf("n %d, %d sides, %v", n, Held(out), err)
	}
	got := out.(*seriesStream).ss //nolint:forcetypeassert // it makes no other
	for side, want := range map[int][]*string{3: c.P90, 4: c.P10} {
		for k, p := range want {
			v := math.NaN()
			if p != nil {
				v, _ = strconv.ParseFloat(*p, 64)
			}
			if g := got[side].Values[k]; g != v && !(math.IsNaN(g) && math.IsNaN(v)) {
				t.Errorf("%s at step %d: %v, want %v", Sides[side], k, g, v)
			}
		}
	}
	if out, _, _ = SelectRange(&seriesStream{ss: ss[:MiddleFrom-1]}); Held(out) != 3 {
		t.Errorf("%d sides of a few", Held(out))
	}
}
