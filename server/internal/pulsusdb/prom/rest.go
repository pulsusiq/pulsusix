package prom

import (
	"math"

	"github.com/digitalis-io/pulsus-dash/server/internal/keyhash"
	"github.com/digitalis-io/pulsus-dash/server/internal/pulsusdb"
)

// Rest is what an answer says of the series that it doesn't give (T07-044).
type Rest string

// The kinds of Rest: nothing; the sum of those left out at each step, as one more series; the highest, the average, the
// lowest and the middle of all of them at each step, in place of any.
const (
	RestNone  Rest = ""
	RestSum   Rest = "sum"
	RestRange Rest = "range"
)

// ValidRest reports whether r is one that a request can ask for.
func ValidRest(r Rest) bool { return r == RestSum || r == RestRange }

// RangeLabel names the series of a RestRange, in the order that they are given.
const RangeLabel = "range"

// Sides are the values of RangeLabel, in their order. Between the last two, percentiles of the series at each step, are the
// middle 80 %: one or two far above the others don't move them.
var Sides = [5]string{"highest", "average", "lowest", "p90", "p10"}

// MiddleFrom is the fewest series whose middle is given: of fewer it says little.
const MiddleFrom = 10

// steps adds series up at each step. A step without a value isn't there; a NaN counts for nothing beside a number.
type steps struct {
	ts             []int64
	sum, high, low []float64
	n              []int
	// there: a series had a sample, whatever it was.
	there []bool
	// all are the series with a number, for what can't be added up; nil when nobody asks for it.
	all *[]*pulsusdb.Series
}

func (a *steps) add(s *pulsusdb.Series) {
	if a.ts == nil {
		k := len(s.Timestamps)
		a.ts, a.sum, a.high, a.low = s.Timestamps, make([]float64, k), make([]float64, k), make([]float64, k)
		a.n, a.there = make([]int, k), make([]bool, k)
	}
	hasNumber := false
	for i, v := range s.Values {
		if !s.Present[i] {
			continue
		}
		a.there[i] = true
		if math.IsNaN(v) {
			continue
		}
		hasNumber = true
		if a.n[i] == 0 {
			a.high[i], a.low[i] = v, v
		} else {
			a.high[i], a.low[i] = max(a.high[i], v), min(a.low[i], v)
		}
		a.sum[i] += v
		a.n[i]++
	}
	if hasNumber && a.all != nil {
		*a.all = append(*a.all, s)
	}
}

func (a *steps) series(ls []pulsusdb.Label, at func(i int) float64) *pulsusdb.Series {
	s := &pulsusdb.Series{Key: keyhash.Labels(ls), Labels: ls, Timestamps: a.ts, Values: make([]float64, len(a.ts)), Present: a.there}
	for i := range s.Values {
		if s.Values[i] = math.NaN(); a.n[i] > 0 {
			s.Values[i] = at(i)
		}
	}
	return s
}

// total is the sum at each step; nil when nothing was added.
func (a *steps) total() *pulsusdb.Series {
	if a.ts == nil {
		return nil
	}
	return a.series(nil, func(i int) float64 { return a.sum[i] })
}

// sides are the series of a RestRange; none when nothing was added.
func (a *steps) sides() []*pulsusdb.Series {
	if a.ts == nil {
		return nil
	}
	side := func(k int, at func(i int) float64) *pulsusdb.Series {
		return a.series([]pulsusdb.Label{{Name: RangeLabel, Value: Sides[k]}}, at)
	}
	out := []*pulsusdb.Series{
		side(0, func(i int) float64 { return a.high[i] }),
		// Of two sides of an overflow or of both infinities there is no average.
		side(1, func(i int) float64 { return a.sum[i] / float64(a.n[i]) }),
		side(2, func(i int) float64 { return a.low[i] }),
	}
	if a.all == nil || len(*a.all) < MiddleFrom {
		return out
	}
	vs := make([]float64, 0, len(*a.all))
	at := func(q float64) func(i int) float64 {
		return func(i int) float64 {
			vs = vs[:0]
			for _, s := range *a.all {
				if s.Present[i] && !math.IsNaN(s.Values[i]) {
					vs = append(vs, s.Values[i])
				}
			}
			return quantile(q, vs)
		}
	}
	return append(out, side(3, at(0.9)), side(4, at(0.1)))
}

// SelectRange reads s to its end and gives the highest, the average, the lowest and, of MiddleFrom and more, the middle of all its
// series at each step, with s's completeness; n is the series with a sample in the range. It holds them until then.
func SelectRange(s Stream) (out Stream, n int, err error) {
	all := steps{all: new([]*pulsusdb.Series)}
	n, err = each(s, func(ser *pulsusdb.Series) { all.add(ser) })
	if err != nil {
		return nil, n, err
	}
	return &seriesStream{ss: all.sides(), comp: s.Completeness()}, n, nil
}

// SidesOf picks the sides and the count out of the answer to RangeAtSource, whatever their order; n is the most series that
// a step had. Of few it leaves the middle out.
func SidesOf(s Stream) (out Stream, n int, err error) {
	var sides [len(Sides)]*pulsusdb.Series
	if _, err = each(s, func(ser *pulsusdb.Series) {
		for _, l := range ser.Labels {
			if l.Name != RangeLabel {
				continue
			}
			for k, name := range Sides {
				if l.Value == name {
					sides[k] = ser
				}
			}
			if l.Value == sideCount {
				for i, v := range ser.Values {
					if ser.Present[i] && v > float64(n) {
						n = int(v)
					}
				}
			}
		}
	}); err != nil {
		return nil, n, err
	}
	var ss []*pulsusdb.Series
	for k, x := range sides {
		if x != nil && (k < 3 || n >= MiddleFrom) {
			ss = append(ss, x)
		}
	}
	return &seriesStream{ss: ss, comp: s.Completeness()}, n, nil
}

const sideCount = "count"

// RangeAtSource is p with the source working out the highest, the average and the lowest of all its series at each step, how many
// there are and, with middle, the two percentiles: all in one request, so that they are read at one resolution. False when that text
// would be too long to send. A moment without a number doesn't count: the comparison leaves it out.
func (p Planned) RangeAtSource(middle bool) (Planned, bool) {
	arms := [][2]string{{"avg(", Sides[1]}, {"min(", Sides[2]}, {"count(", sideCount}}
	if middle {
		arms = append(arms, [2]string{"quantile(0.9, ", Sides[3]}, [2]string{"quantile(0.1, ", Sides[4]})
	}
	of := func(side string) string { return "\n) <= +Inf), \"" + RangeLabel + "\", \"" + side + "\", \"\", \"\")" }
	suffix := of(Sides[0])
	for _, x := range arms {
		suffix += " or label_replace(" + x[0] + "(" + p.Query + of(x[1])
	}
	return p.around("label_replace(max((", suffix)
}
