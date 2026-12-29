package skland

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	apperrors "github.com/mps233/la-pluma/go/internal/util/errors"
	"github.com/mps233/la-pluma/go/internal/util/timefmt"
)

type flexInt int

func (f *flexInt) UnmarshalJSON(data []byte) error {
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "" || trimmed == "null" {
		*f = 0
		return nil
	}
	if strings.HasPrefix(trimmed, `"`) && strings.HasSuffix(trimmed, `"`) {
		unquoted, err := strconv.Unquote(trimmed)
		if err != nil {
			return err
		}
		trimmed = strings.TrimSpace(unquoted)
		if trimmed == "" {
			*f = 0
			return nil
		}
	}
	v, err := strconv.ParseInt(trimmed, 10, 64)
	if err != nil {
		fv, ferr := strconv.ParseFloat(trimmed, 64)
		if ferr != nil {
			return err
		}
		*f = flexInt(int(fv))
		return nil
	}
	*f = flexInt(int(v))
	return nil
}

type cultivatePayload struct {
	Characters []cultivateChar `json:"characters"`
	Items      []cultivateItem `json:"items"`
}

type cultivateChar struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	EvolvePhase    int    `json:"evolvePhase"`
	Level          int    `json:"level"`
	PotentialRank  int    `json:"potentialRank"`
	MainSkillLevel int    `json:"mainSkillLevel"`
	Skills         []struct {
		ID              string `json:"id"`
		Level           int    `json:"level"`
		SpecializeLevel int    `json:"specializeLevel"`
	} `json:"skills"`
	SubSkills []struct {
		ID              string `json:"id"`
		Level           int    `json:"level"`
		SpecializeLevel int    `json:"specializeLevel"`
	} `json:"subSkills"`
	Equips []struct {
		ID    string `json:"id"`
		Level int    `json:"level"`
	} `json:"equips"`
}

type cultivateItem struct {
	ID    string  `json:"id"`
	Count flexInt `json:"count"`
}

type playerPayload struct {
	Status struct {
		UID               string `json:"uid"`
		Name              string `json:"name"`
		Level             int    `json:"level"`
		RegisterTs        int64  `json:"registerTs"`
		LastOnlineTs      int64  `json:"lastOnlineTs"`
		MainStageProgress string `json:"mainStageProgress"`
		Resume            string `json:"resume"`
		Avatar            *struct {
			Type string `json:"type"`
			ID   string `json:"id"`
		} `json:"avatar"`
		Secretary *struct {
			CharID string `json:"charId"`
			SkinID string `json:"skinId"`
		} `json:"secretary"`
		AP struct {
			Current              *int   `json:"current"`
			Max                  *int   `json:"max"`
			CompleteRecoveryTime *int64 `json:"completeRecoveryTime"`
		} `json:"ap"`
	} `json:"status"`
	Chars []struct {
		CharID         string `json:"charId"`
		SkinID         string `json:"skinId"`
		Level          int    `json:"level"`
		EvolvePhase    int    `json:"evolvePhase"`
		PotentialRank  int    `json:"potentialRank"`
		MainSkillLvl   int    `json:"mainSkillLvl"`
		FavorPercent   int    `json:"favorPercent"`
		DefaultEquipID string `json:"defaultEquipId"`
		Skills         []struct {
			ID              string `json:"id"`
			SpecializeLevel int    `json:"specializeLevel"`
		} `json:"skills"`
		Equip []struct {
			ID     string `json:"id"`
			Level  int    `json:"level"`
			Locked bool   `json:"locked"`
		} `json:"equip"`
	} `json:"chars"`
	CharInfoMap map[string]struct {
		ID         string `json:"id"`
		Name       string `json:"name"`
		Rarity     int    `json:"rarity"`
		Profession string `json:"profession"`
	} `json:"charInfoMap"`
	EquipmentInfoMap map[string]struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		TypeIcon string `json:"typeIcon"`
	} `json:"equipmentInfoMap"`
	Skins    []json.RawMessage `json:"skins"`
	Building struct {
		TiredChars []json.RawMessage `json:"tiredChars"`
		Labor      *struct {
			Value    int `json:"value"`
			MaxValue int `json:"maxValue"`
		} `json:"labor"`
		Furniture *struct {
			Total int `json:"total"`
		} `json:"furniture"`
		Control      *buildingRoom  `json:"control"`
		Dormitories  []buildingRoom `json:"dormitories"`
		Manufactures []buildingRoom `json:"manufactures"`
		Tradings     []buildingRoom `json:"tradings"`
		Powers       []buildingRoom `json:"powers"`
		Meeting      *struct {
			SlotID string         `json:"slotId"`
			Chars  []buildingChar `json:"chars"`
			Clue   *struct {
				Board   []string `json:"board"`
				Sharing bool     `json:"sharing"`
			} `json:"clue"`
		} `json:"meeting"`
		Hire *struct {
			SlotID       string         `json:"slotId"`
			Chars        []buildingChar `json:"chars"`
			RefreshCount int            `json:"refreshCount"`
		} `json:"hire"`
		Training *struct {
			Trainee *struct {
				CharID      string `json:"charId"`
				TargetSkill int    `json:"targetSkill"`
			} `json:"trainee"`
			Trainer *struct {
				CharID string `json:"charId"`
			} `json:"trainer"`
			RemainSecs int `json:"remainSecs"`
			SlotState  int `json:"slotState"`
		} `json:"training"`
	} `json:"building"`
	Recruit []struct {
		StartTs  int64 `json:"startTs"`
		FinishTs int64 `json:"finishTs"`
		State    int   `json:"state"`
	} `json:"recruit"`
	Campaign *struct {
		Reward *struct {
			Current int `json:"current"`
			Total   int `json:"total"`
		} `json:"reward"`
	} `json:"campaign"`
	Routine *struct {
		Daily *struct {
			Current int `json:"current"`
			Total   int `json:"total"`
		} `json:"daily"`
		Weekly *struct {
			Current int `json:"current"`
			Total   int `json:"total"`
		} `json:"weekly"`
	} `json:"routine"`
	Tower *struct {
		Reward *struct {
			LowerItem *struct {
				Current int `json:"current"`
				Total   int `json:"total"`
			} `json:"lowerItem"`
			HigherItem *struct {
				Current int `json:"current"`
				Total   int `json:"total"`
			} `json:"higherItem"`
		} `json:"reward"`
	} `json:"tower"`
}

type buildingChar struct {
	CharID string `json:"charId"`
}

func (c *buildingChar) UnmarshalJSON(data []byte) error {
	var raw string
	if err := json.Unmarshal(data, &raw); err == nil {
		c.CharID = strings.TrimSpace(raw)
		return nil
	}
	var obj struct {
		CharID string `json:"charId"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	c.CharID = strings.TrimSpace(obj.CharID)
	return nil
}

type buildingRoom struct {
	SlotID string         `json:"slotId"`
	Chars  []buildingChar `json:"chars"`
}

// extractStationedOperators maps operator charID -> base facility label for all
// operators stationed in Rhodes Island base rooms other than the Training Room
// trainee slot. Returns (map, known) where known is true when the payload
// included building room/facility data.
func extractStationedOperators(p *playerPayload) (map[string]string, bool) {
	if p == nil {
		return nil, false
	}
	b := &p.Building
	known := b.Control != nil || b.Meeting != nil || b.Hire != nil || b.Labor != nil ||
		len(b.Dormitories) > 0 || len(b.Manufactures) > 0 || len(b.Tradings) > 0 || len(b.Powers) > 0
	stationed := make(map[string]string)
	addChars := func(label string, chars []buildingChar) {
		for _, ch := range chars {
			if id := strings.TrimSpace(ch.CharID); id != "" {
				stationed[id] = label
			}
		}
	}
	if b.Control != nil {
		addChars("控制中枢", b.Control.Chars)
	}
	for _, r := range b.Manufactures {
		addChars("制造站", r.Chars)
	}
	for _, r := range b.Tradings {
		addChars("贸易站", r.Chars)
	}
	for _, r := range b.Powers {
		addChars("发电站", r.Chars)
	}
	for _, r := range b.Dormitories {
		addChars("宿舍", r.Chars)
	}
	if b.Meeting != nil {
		addChars("会客室", b.Meeting.Chars)
	}
	if b.Hire != nil {
		addChars("办公室", b.Hire.Chars)
	}
	if b.Training != nil && b.Training.Trainer != nil {
		if id := strings.TrimSpace(b.Training.Trainer.CharID); id != "" {
			stationed[id] = "训练室协助"
		}
	}
	if len(stationed) > 0 {
		known = true
	}
	if len(stationed) == 0 {
		return nil, known
	}
	return stationed, known
}

func buildSanity(currentPtr, maxPtr *int, completePtr *int64) *Sanity {
	var current, maxVal int
	var complete int64
	if currentPtr != nil {
		current = *currentPtr
	}
	if maxPtr != nil {
		maxVal = *maxPtr
	}
	if completePtr != nil {
		complete = *completePtr
	}
	if complete > 10_000_000_000 {
		complete /= 1000
	}
	if complete > 0 {
		if rem := int(time.Until(time.Unix(complete, 0).UTC()).Seconds()); rem > 0 {
			missing := (rem + 359) / 360
			if maxVal == 0 && currentPtr != nil {
				maxVal = current + missing
			}
			if maxVal > 0 {
				computed := maxVal - missing
				if computed < 0 {
					computed = 0
				}
				delta := current - computed
				if delta < 0 {
					delta = -delta
				}
				if currentPtr == nil || delta > 1 {
					current = computed
				}
			}
		} else {
			if maxVal == 0 && currentPtr != nil {
				maxVal = current
			}
			if maxVal > 0 {
				current = maxVal
			}
		}
	}
	if maxVal == 0 {
		maxVal = current
	}
	if current < 0 {
		current = 0
	}
	if maxVal < current {
		maxVal = current
	}
	if maxVal == 0 {
		return nil
	}
	return &Sanity{Current: current, Max: maxVal, ReportAt: timefmt.FormatMillis(time.Now()), CompleteRecoveryTime: complete}
}

func buildSnapshot(cultivateRaw, playerRaw json.RawMessage) (Snapshot, error) {
	var cultivate cultivatePayload
	if len(cultivateRaw) > 0 && json.Unmarshal(cultivateRaw, &cultivate) != nil {
		return Snapshot{}, apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛养成数据无法解析", http.StatusBadGateway, true, nil)
	}
	var player playerPayload
	if len(playerRaw) > 0 && json.Unmarshal(playerRaw, &player) != nil {
		return Snapshot{}, apperrors.WithStatus("AGENT_SKLAND_RESPONSE_INVALID", "森空岛实时数据无法解析", http.StatusBadGateway, true, nil)
	}

	characters := make([]Character, 0, max(len(cultivate.Characters), len(player.Chars)))
	indexByID := make(map[string]int, len(cultivate.Characters)+len(player.Chars))

	for _, raw := range cultivate.Characters {
		if raw.ID == "" {
			continue
		}
		skills := make([]Skill, 0, len(raw.Skills)+len(raw.SubSkills))
		seenSkill := make(map[string]int, len(raw.Skills)+len(raw.SubSkills))
		for _, sk := range raw.Skills {
			if sk.ID == "" {
				continue
			}
			lvl := sk.Level
			if sk.SpecializeLevel > lvl {
				lvl = sk.SpecializeLevel
			}
			seenSkill[sk.ID] = len(skills)
			skills = append(skills, Skill{ID: sk.ID, Level: lvl})
		}
		for _, sk := range raw.SubSkills {
			if sk.ID == "" {
				continue
			}
			lvl := sk.SpecializeLevel
			if sk.Level > lvl {
				lvl = sk.Level
			}
			if idx, ok := seenSkill[sk.ID]; ok {
				if lvl > skills[idx].Level {
					skills[idx].Level = lvl
				}
			} else {
				seenSkill[sk.ID] = len(skills)
				skills = append(skills, Skill{ID: sk.ID, Level: lvl})
			}
		}
		equips := make([]Equip, 0, len(raw.Equips))
		for _, eq := range raw.Equips {
			if eq.ID == "" {
				continue
			}
			entry := Equip{ID: eq.ID, Level: eq.Level}
			if info, ok := player.EquipmentInfoMap[eq.ID]; ok {
				entry.Name = info.Name
				entry.TypeIcon = info.TypeIcon
			}
			equips = append(equips, entry)
		}
		ch := Character{
			ID:             raw.ID,
			Name:           raw.Name,
			EvolvePhase:    raw.EvolvePhase,
			Level:          raw.Level,
			PotentialRank:  raw.PotentialRank,
			MainSkillLevel: raw.MainSkillLevel,
			Skills:         skills,
			Equips:         equips,
		}
		if info, ok := player.CharInfoMap[ch.ID]; ok {
			if ch.Name == "" {
				ch.Name = info.Name
			}
			ch.Rarity = info.Rarity + 1
			ch.Profession = info.Profession
		}
		indexByID[ch.ID] = len(characters)
		characters = append(characters, ch)
	}

	for _, raw := range player.Chars {
		if raw.CharID == "" {
			continue
		}
		idx, exists := indexByID[raw.CharID]
		if !exists {
			ch := Character{
				ID:          raw.CharID,
				EvolvePhase: raw.EvolvePhase,
				Level:       raw.Level,
				Skills:      []Skill{},
			}
			indexByID[ch.ID] = len(characters)
			characters = append(characters, ch)
			idx = len(characters) - 1
		}
		ch := &characters[idx]
		if raw.EvolvePhase > ch.EvolvePhase {
			ch.EvolvePhase = raw.EvolvePhase
		}
		if raw.Level > ch.Level {
			ch.Level = raw.Level
		}
		if raw.PotentialRank > ch.PotentialRank {
			ch.PotentialRank = raw.PotentialRank
		}
		if raw.MainSkillLvl > ch.MainSkillLevel {
			ch.MainSkillLevel = raw.MainSkillLvl
		}
		if raw.FavorPercent > ch.FavorPercent {
			ch.FavorPercent = raw.FavorPercent
		}
		if raw.SkinID != "" {
			ch.SkinID = raw.SkinID
		}
		if raw.DefaultEquipID != "" {
			ch.DefaultEquipID = raw.DefaultEquipID
		}
		if info, ok := player.CharInfoMap[ch.ID]; ok {
			if ch.Name == "" {
				ch.Name = info.Name
			}
			if ch.Rarity == 0 {
				ch.Rarity = info.Rarity + 1
			}
			if ch.Profession == "" {
				ch.Profession = info.Profession
			}
		}
		if len(raw.Skills) > 0 {
			seenSkill := make(map[string]int, len(ch.Skills))
			for i, sk := range ch.Skills {
				seenSkill[sk.ID] = i
			}
			for _, sk := range raw.Skills {
				if sk.ID == "" {
					continue
				}
				if pos, ok := seenSkill[sk.ID]; ok {
					if sk.SpecializeLevel > ch.Skills[pos].Level {
						ch.Skills[pos].Level = sk.SpecializeLevel
					}
				} else {
					seenSkill[sk.ID] = len(ch.Skills)
					ch.Skills = append(ch.Skills, Skill{ID: sk.ID, Level: sk.SpecializeLevel})
				}
			}
		}
		if len(raw.Equip) > 0 {
			seenEquip := make(map[string]int, len(ch.Equips))
			for i, eq := range ch.Equips {
				seenEquip[eq.ID] = i
			}
			for _, eq := range raw.Equip {
				if eq.ID == "" {
					continue
				}
				info := player.EquipmentInfoMap[eq.ID]
				if pos, ok := seenEquip[eq.ID]; ok {
					if eq.Level > ch.Equips[pos].Level {
						ch.Equips[pos].Level = eq.Level
					}
					ch.Equips[pos].Locked = eq.Locked
					if ch.Equips[pos].Name == "" {
						ch.Equips[pos].Name = info.Name
					}
					if ch.Equips[pos].TypeIcon == "" {
						ch.Equips[pos].TypeIcon = info.TypeIcon
					}
				} else {
					seenEquip[eq.ID] = len(ch.Equips)
					ch.Equips = append(ch.Equips, Equip{
						ID:       eq.ID,
						Name:     info.Name,
						TypeIcon: info.TypeIcon,
						Level:    eq.Level,
						Locked:   eq.Locked,
					})
				}
			}
		}
	}

	names := make(map[string]string, len(characters))
	for i := range characters {
		if characters[i].Skills == nil {
			characters[i].Skills = []Skill{}
		}
		names[characters[i].ID] = characters[i].Name
	}

	items := make([]DepotItem, 0, len(cultivate.Items))
	for _, it := range cultivate.Items {
		if it.ID == "" {
			continue
		}
		count := int(it.Count)
		if count < 0 {
			count = 0
		}
		items = append(items, DepotItem{ID: it.ID, Count: count})
	}

	snap := Snapshot{
		Nickname:   player.Status.Name,
		Characters: characters,
		Items:      items,
		Sanity:     buildSanity(player.Status.AP.Current, player.Status.AP.Max, player.Status.AP.CompleteRecoveryTime),
		Profile:    buildProfile(&player, len(characters)),
		Routine:    buildRoutine(&player),
		Campaign:   buildCampaign(&player),
		Building:   buildBuildingSummary(&player),
	}
	if tr := player.Building.Training; tr != nil && tr.Trainee != nil {
		entry := &Training{
			TraineeID: tr.Trainee.CharID, TraineeName: names[tr.Trainee.CharID],
			TargetSkill: tr.Trainee.TargetSkill, RemainSecs: tr.RemainSecs, SlotState: tr.SlotState,
		}
		if tr.Trainer != nil {
			entry.TrainerID, entry.TrainerName = tr.Trainer.CharID, names[tr.Trainer.CharID]
		}
		snap.Training = entry
	}
	return snap, nil
}

func buildProfile(player *playerPayload, charCount int) *Profile {
	st := player.Status
	hasAny := st.Name != "" || st.Level > 0 || st.RegisterTs > 0 || st.Resume != "" || st.MainStageProgress != "" || st.Avatar != nil || st.Secretary != nil || len(player.Skins) > 0
	if !hasAny {
		return nil
	}
	p := &Profile{
		Level:             st.Level,
		Resume:            st.Resume,
		RegisterTs:        st.RegisterTs,
		LastOnlineTs:      st.LastOnlineTs,
		MainStageProgress: st.MainStageProgress,
		CharCount:         charCount,
		SkinCount:         len(player.Skins),
	}
	if st.Avatar != nil {
		p.AvatarType = st.Avatar.Type
		p.AvatarID = st.Avatar.ID
	}
	if st.Secretary != nil {
		p.SecretaryCharID = st.Secretary.CharID
		p.SecretarySkinID = st.Secretary.SkinID
	}
	if player.Building.Furniture != nil {
		p.FurnitureCount = player.Building.Furniture.Total
	}
	return p
}

func buildRoutine(player *playerPayload) *Routine {
	if player.Routine == nil || (player.Routine.Daily == nil && player.Routine.Weekly == nil) {
		return nil
	}
	r := &Routine{}
	if player.Routine.Daily != nil {
		r.DailyCurrent = player.Routine.Daily.Current
		r.DailyTotal = player.Routine.Daily.Total
	}
	if player.Routine.Weekly != nil {
		r.WeeklyCurrent = player.Routine.Weekly.Current
		r.WeeklyTotal = player.Routine.Weekly.Total
	}
	return r
}

func buildCampaign(player *playerPayload) *Campaign {
	if player.Campaign == nil || player.Campaign.Reward == nil {
		return nil
	}
	return &Campaign{
		Current: player.Campaign.Reward.Current,
		Total:   player.Campaign.Reward.Total,
	}
}

func buildBuildingSummary(player *playerPayload) *BuildingSummary {
	b := player.Building
	hasAny := b.Labor != nil || len(b.TiredChars) > 0 || b.Meeting != nil || b.Hire != nil || len(player.Recruit) > 0
	if !hasAny {
		return nil
	}
	nowUnix := time.Now().Unix()
	sum := &BuildingSummary{
		TiredCount: len(b.TiredChars),
	}
	if b.Labor != nil {
		sum.LaborCurrent = b.Labor.Value
		sum.LaborMax = b.Labor.MaxValue
	}
	if b.Meeting != nil && b.Meeting.Clue != nil {
		sum.ClueBoardCount = len(b.Meeting.Clue.Board)
		sum.ClueSharing = b.Meeting.Clue.Sharing
	}
	if b.Hire != nil {
		sum.HireRefreshCount = b.Hire.RefreshCount
	}
	if len(player.Recruit) > 0 {
		sum.RecruitTotal = len(player.Recruit)
		for _, slot := range player.Recruit {
			if slot.State == 3 || (slot.State == 2 && slot.FinishTs > 0 && slot.FinishTs <= nowUnix) {
				sum.RecruitReady++
			}
		}
	}
	return sum
}
