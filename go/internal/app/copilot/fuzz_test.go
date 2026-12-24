package copilot

import (
	"encoding/json"
	"testing"

	"github.com/mps233/la-pluma/go/internal/util/jsval"
)

func FuzzNormalizeCopilotContent(f *testing.F) {
	f.Add(`{"stage_name":"main_17-12","opers":[{"name":"桃金娘","skill":1,"requirements":{"elite":0,"level":1,"module":1}}],"groups":[{"name":"g1","opers":[{"name":"狮蝎","requirements":{"elite":1,"skill_level":7,"module":2}}]}]}`)
	f.Add(`{"opers":"not-an-array","groups":[null,123,{"opers":[{"requirements":{"elite":-5,"level":90,"skill_level":10,"module":3}}]}]}`)
	f.Add(`{}`)
	f.Add(`not json`)

	f.Fuzz(func(t *testing.T, raw string) {
		if len(raw) > 32*1024 {
			return
		}
		var parsed map[string]any
		if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
			_ = ParseCopilotContent(map[string]any{"content": raw})
			return
		}
		content := Content(parsed)
		NormalizeCopilotContentForMAA(content)
		check := func(list []any) {
			for _, item := range list {
				oper := jsval.Record(item)
				if oper == nil {
					continue
				}
				req := jsval.Record(oper["requirements"])
				if req == nil {
					continue
				}
				declared, ok := jsval.Integer(req["elite"])
				if !ok {
					continue
				}
				if required := derivedEliteRequirement(oper, req); required > declared {
					t.Fatalf("post-condition violated after normalize: required=%d > declared=%d for %v", required, declared, oper)
				}
			}
		}
		check(ContentOpers(content))
		for _, g := range ContentGroups(content) {
			if rec := jsval.Record(g); rec != nil {
				check(jsval.Array(rec["opers"]))
			}
		}
	})
}
