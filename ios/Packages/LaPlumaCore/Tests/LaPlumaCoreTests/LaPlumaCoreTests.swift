import Foundation
import Testing
@testable import LaPlumaCore

@Suite("LaPlumaCore")
struct LaPlumaCoreTests {
    @Test("SanityCalculator computes live recovery from completeRecoveryTime")
    func liveSanityRecovery() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Shanghai")!
        let now = Date(timeIntervalSince1970: 1_797_400_000)
        // 120 sanity missing -> 120 * 360 = 43200s remaining
        let sanity = SklandSanity(
            current: 80,
            max: 210,
            completeRecoveryTime: now.timeIntervalSince1970 + 120 * 360
        )
        let reading = SanityCalculator.compute(from: sanity, now: now, calendar: cal)
        #expect(reading != nil)
        #expect(reading?.current == 90)
        #expect(reading?.max == 210)
        #expect(reading?.isFull == false)
        #expect(reading?.isHigh == false)
        #expect(reading?.fullAtLabel != nil)
    }

    @Test("SanityCalculator flags full and high thresholds accurately")
    func sanityThresholds() {
        let now = Date()
        let full = SanityCalculator.compute(from: SklandSanity(current: 210, max: 210), now: now)
        #expect(full?.isFull == true)
        #expect(full?.isHigh == false)
        #expect(full?.fullAtLabel == nil)

        let high = SanityCalculator.compute(
            from: SklandSanity(current: 195, max: 210, completeRecoveryTime: now.timeIntervalSince1970 + 15 * 360),
            now: now
        )
        #expect(high?.isFull == false)
        #expect(high?.isHigh == true)
        #expect(high?.current == 195)
    }

    @Test("DashboardFormatter formats concise running progress and strips verbose prefixes")
    func formatterProgressAndTitles() {
        #expect(DashboardFormatter.formatRunningProgress(step: 2, total: 6, message: nil) == "第 2 / 6 步")
        #expect(DashboardFormatter.formatRunningProgress(step: nil, total: nil, message: "正在执行: 理智作战 (3/7)") == "第 3 / 7 步")
        #expect(DashboardFormatter.formatRunningProgress(step: nil, total: nil, message: "准备就绪") == "")

        #expect(DashboardFormatter.normalizeFlowTaskTitle("正在执行: 自动公招") == "自动公招")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("今日流程 dashboard-quick-start") == "今日流程")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("自动战斗作业", compact: true) == "自动战斗")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("自动战斗作业", compact: false) == "自动战斗作业")
    }

    @Test("TouchCoordinateMapper maps aspect-fit landscape video inside portrait container")
    func touchMappingWithLetterbox() {
        // 400x400 container, 16:9 video -> rendered rect is 400x225 centered at y = 87.5
        let geo = TouchCoordinateMapper.renderedGeometry(
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720
        )
        #expect(geo != nil)
        #expect(abs((geo?.actualWidth ?? 0) - 400) < 0.01)
        #expect(abs((geo?.actualHeight ?? 0) - 225) < 0.01)
        #expect(abs((geo?.offsetY ?? 0) - 87.5) < 0.01)

        // Point inside letterbox bar should be rejected when requireInside == true
        let outside = TouchCoordinateMapper.mapPoint(
            localX: 200, localY: 20,
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720,
            targetWidth: 1280, targetHeight: 720,
            requireInside: true
        )
        #expect(outside == nil)

        // Center of container maps to center of 1280x720
        let center = TouchCoordinateMapper.mapPoint(
            localX: 200, localY: 200,
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720,
            targetWidth: 1280, targetHeight: 720,
            requireInside: true
        )
        #expect(center == MappedTouchPoint(x: 640, y: 360, width: 1280, height: 720))
    }

    @Test("ServerURLNormalizer handles bare host:port and WebSocket upgrade")
    func serverURLNormalization() {
        let url = ServerURLNormalizer.normalize("mps.sgponte:32123/")
        #expect(url?.absoluteString == "http://mps.sgponte:32123")

        let https = ServerURLNormalizer.normalize("https://la-pluma.example.com/")
        #expect(https?.absoluteString == "https://la-pluma.example.com")

        let ws = ServerURLNormalizer.webSocketURL(
            baseURL: url!,
            path: "/webrtc-signaling/connect_client",
            queryItems: [URLQueryItem(name: "token", value: "abc")]
        )
        #expect(ws?.absoluteString == "ws://mps.sgponte:32123/webrtc-signaling/connect_client?token=abc")
    }

    @Test("LogLineParser parses bracketed logs and summarizes MAA callbacks")
    func logLineParsing() {
        let plain = LogLineParser.parseLine("[2026-12-16 23:05:12.123][WARN] Low sanity remaining")
        #expect(plain.time == "23:05:12")
        #expect(plain.level == .warn)
        #expect(plain.message == "Low sanity remaining")

        let callback = LogLineParser.parseLine(
            "[2026-12-16 23:05:14][INFO] Assistant::append_callback | TaskChainStart {\"taskchain\":\"Fight\"}"
        )
        #expect(callback.level == .info)
        #expect(callback.message == "任务开始：作战")

        let errCallback = LogLineParser.parseLine(
            "[2026-12-16 23:06:01][INFO] Assistant::append_callback | TaskChainError {\"taskchain\":\"Copilot\"}"
        )
        #expect(errCallback.level == .error)
        #expect(errCallback.message == "任务失败：作业执行")

        let stoppedCallback = LogLineParser.parseLine(
            "[2026-12-29 20:04:56][INFO] Assistant::append_callback | TaskChainStopped {\"taskchain\":\"Reclamation\"}"
        )
        #expect(stoppedCallback.level == .warn)
        #expect(stoppedCallback.message == "任务已停止：生息演算")

        let infrastCallback = LogLineParser.parseLine(
            "[2026-12-29 20:04:56][INFO] Assistant::append_callback | SubTaskExtraInfo {\"what\":\"ProductOfFacility\",\"details\":{\"facility\":\"Mfg\",\"index\":1,\"product\":\"PureGold\"}}"
        )
        #expect(infrastCallback.message == "基建产物：制造站 2 · 赤金")

        let recruitCallback = LogLineParser.parseLine(
            "[2026-12-29 20:05:00][INFO] Assistant::append_callback | SubTaskExtraInfo {\"what\":\"RecruitSpecialTag\",\"details\":{\"tag\":\"高级资深干员\"}}"
        )
        #expect(recruitCallback.level == .warn)
        #expect(recruitCallback.message == "公招发现稀有标签：高级资深干员")

        let sanityCallback = LogLineParser.parseLine(
            "[2026-12-29 20:05:01][INFO] Assistant::append_callback | SubTaskExtraInfo {\"what\":\"SanityBeforeStage\",\"details\":{\"current_sanity\":69,\"max_sanity\":210}}"
        )
        #expect(sanityCallback.message == "战前理智：69/210")

        let notUsePrts = LogLineParser.parseLine(
            "[2026-12-30 17:58:05][ERROR] Assistant::append_callback | SubTaskError {\"first\":[\"NotUsePrts\"],\"taskchain\":\"Copilot\"}"
        )
        #expect(notUsePrts.level == .info)
        #expect(notUsePrts.message.contains("检查代理指挥"))

        let formation = LogLineParser.parseLine(
            "[2026-12-30 17:58:08][INFO] Assistant::append_callback | SubTaskExtraInfo {\"what\":\"BattleFormation\",\"details\":{\"formation\":[\"维什戴尔\",\"棘刺\"]}}"
        )
        #expect(formation.message == "作业编队目标：维什戴尔、棘刺")

        let trainingLeft = LogLineParser.parseLine(
            "[2026-12-30 17:58:08][INFO] Assistant::append_callback | SubTaskExtraInfo {\"what\":\"InfrastTrainingTimeLeft\",\"details\":{\"level\":3,\"operator\":\"歌蕾蒂娅\",\"skill\":\"缺水的碎漩狂舞\",\"time\":\"07:35:32\"}}"
        )
        #expect(trainingLeft.message == "训练室专精中：歌蕾蒂娅·缺水的碎漩狂舞 M3（剩余 07:35:32）")

        let fps = LogLineParser.parseLine(
            "[2026-12-30 17:58:08][INFO] Assistant::append_callback | ConnectionInfo {\"what\":\"EmulatorFPS\",\"details\":{\"fps\":60}}"
        )
        #expect(fps.message == "模拟器帧率：60 FPS")

        let shanghai = TimeZone(identifier: "Asia/Shanghai")!
        #expect(LogLineParser.formatFallbackTime("2026-12-30T09:57:10Z", timeZone: shanghai) == "17:57:10")
        #expect(LogLineParser.formatFallbackTime("2026-12-30T09:57:10.456Z", timeZone: shanghai) == "17:57:10")
        #expect(LogLineParser.formatFallbackTime("17:57:10", timeZone: shanghai) == "17:57:10")
    }

    @Test("AutomationConfigPayload decodes task flow and produces concise param summaries")
    func automationConfigDecoding() throws {
        let json = """
        {
          "taskFlow": [
            {
              "id": "fight-1",
              "commandId": "fight",
              "enabled": true,
              "params": {
                "stages": [{"stage": "1-7"}, {"stage": "CE-6"}],
                "medicine": 2
              }
            }
          ],
          "schedule": {
            "enabled": true,
            "times": ["04:00", "16:30"]
          }
        }
        """.data(using: .utf8)!
        let decoded = try JSONDecoder().decode(AutomationConfigPayload.self, from: json)
        #expect(decoded.taskFlow.count == 1)
        #expect(decoded.taskFlow[0].displayName == "理智作战")
        #expect(decoded.taskFlow[0].paramSummary == "1-7 → CE-6 · 吃药 ×2")
        #expect(decoded.schedule?.normalizedEntries.count == 2)
    }

    @Test("DropStatisticsResponse decodes totals, items, stages, and daily trend")
    func dropStatisticsDecoding() throws {
        let json = """
        {
          "total": {"sanity": 360, "battles": 18, "medicine": 1, "stone": 0},
          "items": {"固源岩": {"count": 24, "iconId": "MTL_SL_G2"}},
          "stages": {"1-7": {"battles": 18, "sanity": 108, "items": {"固源岩": 24}}},
          "dailyTrend": [{"date": "2026-12-16", "sanity": 360, "battles": 18}]
        }
        """.data(using: .utf8)!
        let stats = try JSONDecoder().decode(DropStatisticsResponse.self, from: json)
        #expect(stats.total.battles == 18)
        #expect(stats.items["固源岩"]?.count == 24)
        #expect(stats.dailyTrend?.first?.date == "2026-12-16")
    }

    @Test("RoguelikeProgressInfo and CustomToolsListResponse decode cleanly")
    func roguelikeAndToolsDecoding() throws {
        let statusJSON = """
        {
          "isRunning": true,
          "taskName": "集成战略",
          "taskType": "roguelike",
          "roguelikeProgress": {
            "status": "running",
            "theme": "Sarkaz",
            "floor": 3,
            "step": 7,
            "investmentCount": 42,
            "investmentTotal": 999
          }
        }
        """.data(using: .utf8)!
        let snap = try JSONDecoder().decode(TaskStatusSnapshot.self, from: statusJSON)
        #expect(snap.isRunning == true)
        #expect(snap.roguelikeProgress?.theme == "Sarkaz")
        #expect(snap.roguelikeProgress?.floor == 3)

        let toolsJSON = """
        {
          "tools": [
            {"id": "auto-raise-potential", "name": "自动提升潜能", "description": "自动使用信物提升干员潜能", "requiresParams": true}
          ]
        }
        """.data(using: .utf8)!
        let tools = try JSONDecoder().decode(CustomToolsListResponse.self, from: toolsJSON)
        #expect(tools.tools.count == 1)
        #expect(tools.tools[0].id == "auto-raise-potential")
    }

    @Test("WebRTCSignalingHelper normalizes ICE servers and filters loopback/IPv6 candidates")
    func webrtcSignalingHelper() {
        let servers = WebRTCSignalingHelper.normalizeICEServers([
            [
                "urls": [" turn:@mps.sgponte:3478?transport=tcp ", "stun:mps.sgponte:3478", ""],
                "username": "u",
                "credential": "p",
            ]
        ])
        #expect(servers.count == 1)
        #expect(servers[0].urls == ["turn:mps.sgponte:3478?transport=tcp", "stun:mps.sgponte:3478"])
        #expect(servers[0].username == "u")

        let sdp = [
            "v=0",
            "m=video 9 UDP/TLS/RTP/SAVPF 102",
            "c=IN IP4 0.0.0.0",
            "a=candidate:1 1 udp 2122260223 127.0.0.1 50000 typ host",
            "a=candidate:2 1 udp 2122260223 192.168.1.10 50001 typ host",
            "a=candidate:3 1 udp 2122260223 fe80::1 50002 typ host",
            "a=candidate:4 1 udp 16777215 203.0.113.5 50003 typ relay",
        ].joined(separator: "\r\n")

        let filteredAuto = WebRTCSignalingHelper.filterSDPCandidates(sdp, path: .auto, ipPreference: .ipv4)
        #expect(!filteredAuto.contains("127.0.0.1"))
        #expect(!filteredAuto.contains("fe80::1"))
        #expect(filteredAuto.contains("192.168.1.10"))
        #expect(filteredAuto.contains("203.0.113.5"))

        let filteredRelay = WebRTCSignalingHelper.filterSDPCandidates(sdp, path: .relay, ipPreference: .ipv4)
        #expect(!filteredRelay.contains("192.168.1.10"))
        #expect(filteredRelay.contains("203.0.113.5"))

        let hinted = WebRTCSignalingHelper.applyVideoBitrateHint(to: sdp, bitrateBps: 8_000_000)
        #expect(hinted.contains("b=AS:8000"))
        #expect(!WebRTCSignalingHelper.isVideoRejected(sdp: sdp))
        #expect(WebRTCSignalingHelper.isVideoRejected(sdp: "v=0\r\nm=video 0 UDP/TLS/RTP/SAVPF 102"))
    }

    @Test("NotificationSettingsModel and MasteryOperatorDetail decode partial/full payloads safely")
    func notificationsAndMasteryDecoding() throws {
        let notifJSON = """
        {
          "enabled": true,
          "channels": {
            "telegram": {"enabled": true, "botToken": "123:abc", "chatId": -100123456},
            "webhook": {"enabled": true, "url": "https://example.com/hook"}
          }
        }
        """.data(using: .utf8)!
        let notif = try JSONDecoder().decode(NotificationSettingsModel.self, from: notifJSON)
        #expect(notif.enabled == true)
        #expect(notif.channels.telegram.chatId == "-100123456")
        #expect(notif.channels.webhook.header == "")
        #expect(notif.channels.webhook.secret == "")

        let masteryJSON = """
        {
          "campaign": {
            "status": "running",
            "settings": {
              "probeIntervalMinutes": 120,
              "onItemBlocked": "pause",
              "autoStartGame": true,
              "notifyOnComplete": true,
              "notifyOnBlocked": false
            }
          },
          "items": [
            {
              "id": "m-1",
              "operatorId": "char_1035_wisdel",
              "operatorName": "维什戴尔",
              "skillIndex": 3,
              "skillName": "爆裂黎明",
              "targetLevel": 3,
              "declaredLevel": 1,
              "confirmedLevel": 1,
              "phase": "training",
              "enabled": true,
              "order": 0,
              "attempts": 2
            }
          ]
        }
        """.data(using: .utf8)!
        let mastery = try JSONDecoder().decode(MasteryQueueStatus.self, from: masteryJSON)
        #expect(mastery.isRunning == true)
        #expect(mastery.campaign.settings?.probeIntervalMinutes == 120)
        #expect(mastery.items?.first?.targetLevel == 3)
        #expect(mastery.items?.first?.skillIndex == 3)
    }

    @Test("Asset URLs use /api/maa-assets/avatar and strip skin suffixes, DropItemSummary handles numeric iconId")
    func assetURLsAndDropSummary() throws {
        let base = URL(string: "http://mps.sgponte:32123")!
        let avatar = LaPlumaClient.operatorAvatarURL(baseURL: base, charID: "char_421_crow#2")
        #expect(avatar?.absoluteString == "http://mps.sgponte:32123/api/maa-assets/avatar/char_421_crow")
        let item = LaPlumaClient.itemIconURL(baseURL: base, iconID: "30012")
        #expect(item?.absoluteString == "http://mps.sgponte:32123/api/maa-assets/item/30012")
        let banner = LaPlumaClient.activityBannerURL(baseURL: base, code: "OO", name: "直到大地变成一颗酸橙")
        #expect(banner?.path == "/api/maa-assets/activity-banner")
        #expect(banner?.query?.contains("code=OO") == true)
        let logo = LaPlumaClient.activityLogoURL(baseURL: base, code: "OO", name: "直到大地变成一颗酸橙")
        #expect(logo?.path == "/api/maa-assets/activity-logo")
        #expect(logo?.query?.contains("code=OO") == true)
        #expect(LaPlumaClient.activityBannerURL(baseURL: base, code: "  ", name: nil) == nil)
        #expect(LaPlumaClient.activityLogoURL(baseURL: base, code: "  ", name: nil) == nil)
        let modIcon = LaPlumaClient.moduleTypeIconURL(baseURL: base, typeIcon: "WAH-Y.png")
        #expect(modIcon?.absoluteString == "http://mps.sgponte:32123/api/maa-assets/module-type/wah-y")
        #expect(LaPlumaClient.moduleTypeIconURL(baseURL: base, typeIcon: "  ") == nil)

        let dropJSON = """
        {"itemName": "固源岩", "count": 3, "itemId": 30012}
        """.data(using: .utf8)!
        let drop = try JSONDecoder().decode(DropItemSummary.self, from: dropJSON)
        #expect(drop.name == "固源岩")
        #expect(drop.count == 3)
        #expect(drop.iconId == "30012")

        let emptyStageRecord = try JSONDecoder().decode(
            DropRecordSummary.self,
            from: #"{"stage": "  ", "items": [{"name": "furni", "count": 1}]}"#.data(using: .utf8)!
        )
        #expect(emptyStageRecord.resolvedStage == "未知关卡")
    }

    @Test("CombatUserConfig decodes Web combat-tasks schema and builds --loop-times args accurately")
    func combatConfigAndURIHelper() throws {
        let json = """
        {
          "taskInputs": { "copilot": "prts://s56593", "ssscopilot": "prts://9001" },
          "advancedParams": {
            "copilot": {
              "ignoreRequirements": true,
              "loopTimes": 3,
              "raid": "both",
              "formationIndex": "2",
              "addTrust": true,
              "useSanityPotion": true,
              "supportUsage": "2",
              "supportName": "玛恩纳",
              "allowOneMissingOperator": true,
              "userAdditional": "桃金娘:1"
            },
            "ssscopilot": { "loopTimes": 4 }
          },
          "autoFormation": { "copilot": true },
          "copilotSetExecutionMode": "app",
          "copilotSetSelections": { "56593": [0, 2] }
        }
        """.data(using: .utf8)!
        let cfg = try JSONDecoder().decode(CombatUserConfig.self, from: json)
        #expect(cfg.copilotFormationMode == .on)
        #expect(cfg.setExecutionMode == .cli)
        #expect(cfg.advancedParams.copilot.raidMode == .both)
        #expect(cfg.advancedParams.copilot.loopTimesInt == 3)
        #expect(cfg.advancedParams.ssscopilot.loopTimesInt == 4)

        let copilotArgs = cfg.buildSingleCopilotArgs(uris: ["prts://26766"])
        #expect(copilotArgs.contains("--formation"))
        #expect(copilotArgs.contains("--loop-times"))
        #expect(copilotArgs.contains("3"))
        #expect(!copilotArgs.contains("--times"))
        #expect(copilotArgs.contains("--raid"))
        #expect(copilotArgs.contains("both"))
        #expect(copilotArgs.contains("--support-unit-name"))
        #expect(copilotArgs.contains("玛恩纳"))

        let sssArgs = cfg.buildSSSArgs(uri: "prts://9001")
        #expect(sssArgs == ["prts://9001", "--loop-times", "4"])

        #expect(CopilotInputHelper.parseURI("maa://s56593")?.formatted == "prts://s56593")
        #expect(CopilotInputHelper.parseURI("prts://26766s")?.isSet == true)
        #expect(CopilotInputHelper.normalizeSingleToken("https://prts.plus/id/12345") == "prts://12345")
        #expect(CopilotInputHelper.normalizeSingleToken("https://prts.plus/set/56593") == "prts://s56593")
        #expect(CopilotInputHelper.isLinkOrPathInput("EX-8") == false)
        #expect(CopilotInputHelper.isLinkOrPathInput("prts://s56593") == true)
    }

    @Test("TrainingPlanResponse decodes Go StageOpenInfo object and integer estimatedTime; AutomationTaskItem preserves taskType")
    func trainingPlanAndAutomationRoundTrip() throws {
        let planJSON = """
        {
          "mode": "current",
          "operators": [{"id": "char_421_crow", "name": "羽毛笔"}],
          "stages": [
            {
              "stage": "1-7",
              "times": 12,
              "sanity": 72,
              "isOpen": {"isOpen": true, "stageName": "固源岩"},
              "materials": [{"id": "30012", "name": "固源岩", "count": 15}]
            }
          ],
          "totalSanity": 72,
          "estimatedTime": 18,
          "summary": {"backlogCount": 1, "openStageCount": 1, "closedStageCount": 0}
        }
        """.data(using: .utf8)!
        let plan = try JSONDecoder().decode(TrainingPlanResponse.self, from: planJSON)
        #expect(plan.stages?.first?.isOpen == true)
        #expect(plan.stages?.first?.stageName == "固源岩")
        #expect(plan.stages?.first?.resolvedTimes == 12)
        #expect(plan.stages?.first?.resolvedSanity == 72)
        #expect(plan.estimatedTime == "约 18 分钟")
        #expect(plan.operators?.count == 1)

        let taskJSON = """
        {"id":"fight-1","commandId":"fight","taskType":"Fight","name":"理智作战","enabled":true,"params":{"fiammetta_targets":["令","棘刺"]}}
        """.data(using: .utf8)!
        let task = try JSONDecoder().decode(AutomationTaskItem.self, from: taskJSON)
        #expect(task.taskType == "Fight")
        #expect(task.params["fiammetta_targets"]?.commaJoinedString == "令,棘刺")
        let encoded = try JSONEncoder().encode(task)
        let roundTripped = try JSONDecoder().decode(AutomationTaskItem.self, from: encoded)
        #expect(roundTripped.taskType == "Fight")

        let dropItemJSON = """
        {"count": 4, "iconId": 30012}
        """.data(using: .utf8)!
        let dropItem = try JSONDecoder().decode(DropStatItemEntry.self, from: dropItemJSON)
        #expect(dropItem.iconId == "30012")

        let badMasterySettings = try JSONDecoder().decode(MasterySettings.self, from: "{\"probeIntervalMinutes\": 30}".data(using: .utf8)!)
        #expect(badMasterySettings.probeIntervalMinutes == 60)
        #expect(badMasterySettings.autoCloseGame == true)

        let autoMasterySettings = try JSONDecoder().decode(
            MasterySettings.self,
            from: "{\"probeIntervalMinutes\": 120, \"autoCloseGame\": false}".data(using: .utf8)!
        )
        #expect(autoMasterySettings.probeIntervalMinutes == 120)
        #expect(autoMasterySettings.autoCloseGame == false)

        let candidateJSON = """
        {
          "id": "char_172_svrash",
          "name": "银灰",
          "rarity": 6,
          "profession": "近卫",
          "currentElite": 2,
          "currentLevel": 90,
          "owned": true,
          "skillCount": 3,
          "eligible": true,
          "skills": [
            {"index": 1, "skillId": "skchr_svrash_1", "name": "强力击·γ型", "currentMastery": 0},
            {"index": 2, "skillId": "skchr_svrash_2", "name": "雪境生存法则", "currentMastery": 1},
            {"index": 3, "skillId": "skchr_svrash_3", "name": "真银斩", "currentMastery": 3}
          ]
        }
        """.data(using: .utf8)!
        let decodedCand = try JSONDecoder().decode(MasteryCandidate.self, from: candidateJSON)
        #expect(decodedCand.skills.count == 3)
        #expect(decodedCand.skills[0].currentMastery == 0)
        #expect(decodedCand.skills[1].currentMastery == 1)
        #expect(decodedCand.skills[2].currentMastery == 3)

        let skillDetailJSON = """
        {
          "index": 3,
          "skillId": "skchr_svrash_3",
          "name": "真银斩",
          "iconUrl": "https://web.hycdn.cn/arknights/game/assets/char_skill/skchr_svrash_3.png",
          "spType": "auto",
          "skillType": "manual",
          "currentMastery": 2,
          "levelDetails": [
            {"masteryLevel": 0, "description": "攻击力+140%", "spCost": 90, "initSp": 60, "duration": 26},
            {"masteryLevel": 3, "description": "攻击力+200%", "spCost": 90, "initSp": 75, "duration": 30}
          ]
        }
        """.data(using: .utf8)!
        let decodedSkill = try JSONDecoder().decode(MasterySkillDetail.self, from: skillDetailJSON)
        #expect(decodedSkill.spType == "auto")
        #expect(decodedSkill.skillType == "manual")
        #expect(decodedSkill.levelDetails.count == 2)
        #expect(decodedSkill.levelDetails[1].initSp == 75)
        #expect(decodedSkill.levelDetails[1].description == "攻击力+200%")
    }

    @Test("P1 models decode Skland multi-accounts, DeviceDiscovery, AutoUpdate, AuditEvent, and ScheduleSummary")
    func p1ModelsDecodeCleanly() throws {
        let sklandJSON = """
        {
          "configured": true,
          "activeAccountId": "acc-1",
          "uid": "1001",
          "nickname": "博士A",
          "accounts": [
            {"id": "acc-1", "uid": "1001", "channel": "官服", "nickname": "博士A", "active": true},
            {"id": "acc-2", "uid": "2002", "channel": "B服", "nickname": "博士B", "active": false}
          ],
          "bindings": [
            {"uid": "1001", "channelName": "官服", "nickname": "博士A", "isOfficial": true},
            {"uid": "1002", "channelName": "B服", "nickname": "小号", "isOfficial": false}
          ]
        }
        """.data(using: .utf8)!
        let sk = try JSONDecoder().decode(SklandStatus.self, from: sklandJSON)
        #expect(sk.accounts?.count == 2)
        #expect(sk.bindings?.count == 2)
        #expect(sk.activeAccountId == "acc-1")

        let discoveryJSON = """
        {
          "success": true,
          "message": "发现 1 台设备",
          "devices": [{"address": "127.0.0.1:16384", "state": "device", "source": "adb"}],
          "candidates": [{"address": "127.0.0.1:5555", "state": "candidate", "source": "local-port"}]
        }
        """.data(using: .utf8)!
        let disc = try JSONDecoder().decode(DeviceDiscoveryResult.self, from: discoveryJSON)
        #expect(disc.allFound.count == 2)

        let autoUpd = try JSONDecoder().decode(AutoUpdateConfig.self, from: "{\"enabled\": true, \"time\": \"04:30\"}".data(using: .utf8)!)
        #expect(autoUpd.enabled == true)
        #expect(autoUpd.time == "04:30")
        #expect(autoUpd.updateCore == true)
        #expect(autoUpd.updateResources == true)

        let maaProg = try JSONDecoder().decode(
            MaaUpdateProgress.self,
            from: "{\"active\":true,\"kind\":\"core\",\"phase\":\"downloading\",\"bytesDownloaded\":5242880,\"totalBytes\":10485760,\"percent\":50,\"message\":\"正在下载 MaaCore...\"}".data(using: .utf8)!
        )
        #expect(maaProg.active == true)
        #expect(maaProg.kind == "core")
        #expect(maaProg.percent == 50)

        let connCfg = try JSONDecoder().decode(
            MaaConnectionSettings.self,
            from: "{\"adb_path\":\"adb\",\"address\":\"127.0.0.1:16384\",\"deployment_with_pause\":true,\"adb_lite_enabled\":true}".data(using: .utf8)!
        )
        #expect(connCfg.deployment_with_pause == true)
        #expect(connCfg.adb_lite_enabled == true)

        let auditResp = try JSONDecoder().decode(
            AuthAuditResponse.self,
            from: "{\"events\": [{\"id\":\"e1\",\"action\":\"login\",\"device\":\"iOS App\",\"success\":true,\"timestamp\":\"2026-12-19T10:00:00Z\"}]}".data(using: .utf8)!
        )
        #expect(auditResp.events.count == 1)
        #expect(auditResp.events[0].action == "login")

        let sched = try JSONDecoder().decode(
            ScheduleExecutionStatus.self,
            from: "{\"isRunning\":false,\"lastTaskName\":\"每日流程\",\"lastResult\":{\"successCount\":5,\"failedCount\":0}}".data(using: .utf8)!
        )
        #expect(sched.resolvedLastTaskName == "每日流程")
        #expect(sched.resolvedLastSummaryText == "成功 5")
    }

    @Test("P2 models decode OperBox, Depot, MasteryPreflight, TrainingSettings, and LogCleanupResult")
    func p2ModelsDecodeCleanly() throws {
        let operBoxJSON = """
        {
          "timestamp": "2026-12-19T10:00:00Z",
          "operCount": 1,
          "totalOperCount": 2,
          "data": [
            {"id": "char_421_crow", "name": "羽毛笔", "rarity": 5, "own": true, "elite": 2, "level": 80, "potential": 6, "skills": [{"level": 3}], "equips": [{"level": 3, "locked": false}]}
          ],
          "allOpers": [
            {"id": "char_421_crow", "name": "羽毛笔", "rarity": 5, "own": true},
            {"id": "char_002_amiya", "name": "阿米娅", "rarity": 5, "own": false}
          ]
        }
        """.data(using: .utf8)!
        let box = try JSONDecoder().decode(OperBoxDataResponse.self, from: operBoxJSON)
        #expect(box.operators.count == 2)
        #expect(box.operators[0].maxMastery == 3)
        #expect(box.operators[0].maxEquipLevel == 3)
        #expect(box.operators[1].own == false)

        let depotJSON = """
        {
          "itemCount": 2,
          "complete": true,
          "items": [
            {"id": "30012", "name": "固源岩", "count": "42", "iconId": 30012, "classifyType": "MATERIAL", "sortId": 10},
            {"id": "4001", "name": "龙门币", "count": 120000, "icon": "GOLD", "classifyType": "NORMAL", "sortId": 1}
          ]
        }
        """.data(using: .utf8)!
        let depot = try JSONDecoder().decode(DepotDataResponse.self, from: depotJSON)
        #expect(depot.items.count == 2)
        #expect(depot.items[0].count == 42)
        #expect(depot.items[0].resolvedIconID == "30012")
        #expect(depot.items[1].resolvedIconID == "GOLD")

        let preflightJSON = """
        {
          "supported": true,
          "masteryData": {"available": true, "operatorCount": 280},
          "runtime": {"supported": true, "cli": "v0.5.0", "core": "v5.14.0"}
        }
        """.data(using: .utf8)!
        let pf = try JSONDecoder().decode(MasteryPreflightResponse.self, from: preflightJSON)
        #expect(pf.isReady == true)
        #expect(pf.blockingReason == nil)

        let cleanup = try JSONDecoder().decode(LogCleanupResult.self, from: "{\"removed\": 3, \"freedBytes\": 2097152, \"remainingBytes\": 1024}".data(using: .utf8)!)
        #expect(cleanup.removed == 3)
        #expect(cleanup.freedBytes == 2_097_152)
    }

    @Test func trainingPlanReencodesEstimatedTimeAsInt() throws {
        let json = """
        {
          "mode": "current",
          "totalSanity": 180,
          "estimatedTime": 95,
          "stages": [
            {"stage": "1-7", "totalTimes": 10, "sanity": 60, "isOpen": true, "materials": [{"id": "30012", "name": "固源岩", "count": 10}]}
          ]
        }
        """.data(using: .utf8)!
        let decoded = try JSONDecoder().decode(TrainingPlanResponse.self, from: json)
        #expect(decoded.estimatedTimeMinutes == 95)
        #expect(decoded.estimatedTime == "约 1 小时 35 分钟")

        let reencoded = try JSONEncoder().encode(decoded)
        let obj = try JSONSerialization.jsonObject(with: reencoded) as? [String: Any]
        #expect(obj?["estimatedTime"] as? Int == 95)
    }

    @Test("CopilotInputHelper infers normal for non-EX and both for EX copilots")
    func copilotDefaultRaidModeInference() {
        #expect(CopilotInputHelper.defaultRaidMode(name: "未许之地 全关卡 作者萨拉托加", stages: ["UR-1", "UR-8"]) == .normal)
        #expect(CopilotInputHelper.defaultRaidMode(name: "未许之地 EX 全关卡", stages: ["UR-EX-1", "UR-EX-8"]) == .both)
        #expect(CopilotInputHelper.defaultRaidMode(name: "未许之地EX1-8摆完挂机") == .both)
        #expect(CopilotInputHelper.defaultRaidMode(name: "单核挂机", stages: ["EX-8"]) == .both)
        #expect(CopilotInputHelper.defaultRaidMode(name: "Next Stage Index", stages: ["1-7"]) == .normal)
    }

    @Test("AppUpdateStatus and AppUpdateInstallResponse decode cleanly")
    func appUpdateModelsDecoding() throws {
        let statusJSON = """
        {
          "currentVersion": "1.2.1",
          "latestVersion": "1.3.0",
          "hasUpdate": true,
          "releaseName": "v1.3.0",
          "releaseUrl": "https://github.com/mps233/La-pluma/releases/tag/v1.3.0",
          "installUrl": "https://github.com/mps233/La-pluma/releases/download/v1.3.0/La-Pluma-macos-arm64.zip",
          "installAssetName": "La-Pluma-macos-arm64.zip",
          "installAssetSize": 52428800,
          "checksumsUrl": "https://github.com/mps233/La-pluma/releases/download/v1.3.0/SHA256SUMS.txt",
          "notes": "Native SwiftUI macOS app",
          "platform": "darwin",
          "arch": "arm64",
          "canAutoInstall": true,
          "canRemoteInstall": true
        }
        """.data(using: .utf8)!
        let status = try JSONDecoder().decode(AppUpdateStatus.self, from: statusJSON)
        #expect(status.currentVersion == "1.2.1")
        #expect(status.latestVersion == "1.3.0")
        #expect(status.hasUpdate == true)
        #expect(status.canAutoInstall == true)
        #expect(status.canRemoteInstall == true)
        #expect(status.installAssetName == "La-Pluma-macos-arm64.zip")

        let installJSON = """
        {
          "started": true,
          "targetVersion": "1.3.0",
          "assetName": "La-Pluma-macos-arm64.zip",
          "progress": {
            "active": true,
            "phase": "downloading",
            "downloaded": 1048576,
            "total": 52428800,
            "percent": 2,
            "message": "正在下载更新包"
          }
        }
        """.data(using: .utf8)!
        let resp = try JSONDecoder().decode(AppUpdateInstallResponse.self, from: installJSON)
        #expect(resp.started == true)
        #expect(resp.targetVersion == "1.3.0")
        #expect(resp.progress?.active == true)
        #expect(resp.progress?.phase == "downloading")
        #expect(resp.progress?.percent == 2)
    }

    @Test("ModuleCatalogResponse and ModuleQueueResponse decode operator modules, missions, and auto-synced plan")
    func moduleTrainingResponsesDecode() throws {
        let catalogJSON = """
        {
          "operators": [
            {
              "id": "char_svrash",
              "name": "银灰",
              "rarity": 6,
              "profession": "近卫",
              "professionId": "WARRIOR",
              "owned": true,
              "currentElite": 2,
              "currentLevel": 90,
              "currentFavor": 200,
              "hasModuleData": true,
              "unlockedCount": 1,
              "maxedCount": 0,
              "totalModules": 2,
              "canTrain": true,
              "modules": [
                {
                  "id": "uniequip_002_svrash",
                  "name": "雪境",
                  "typeLabel": "X",
                  "order": 1,
                  "unlockEvolvePhase": 2,
                  "unlockLevel": 60,
                  "unlockFavor": 100,
                  "hasUnlockMission": true,
                  "missions": [
                    { "id": "m1", "desc": "3星通关 BI-7", "jumpStageCode": "BI-7", "status": "pending" }
                  ],
                  "levels": [
                    { "level": 1, "lmd": 80000, "materials": [{ "id": "30013", "name": "固源岩组", "count": 4 }] }
                  ],
                  "currentLevel": 0,
                  "locked": true,
                  "equipped": false,
                  "unlockReady": true,
                  "canUpgrade": true,
                  "levelKnown": true
                }
              ]
            }
          ],
          "count": 1,
          "counts": { "upgradable": 1, "owned": 1, "all": 1 },
          "hasModuleData": true,
          "hasSklandEquips": true,
          "missionProgressSupported": false
        }
        """.data(using: .utf8)!
        let catalog = try JSONDecoder().decode(ModuleCatalogResponse.self, from: catalogJSON)
        #expect(catalog.operators.count == 1)
        #expect(catalog.operators[0].modules[0].typeLabel == "X")
        #expect(catalog.operators[0].modules[0].missions[0].jumpStageCode == "BI-7")
        #expect(catalog.missionProgressSupported == false)

        let queueJSON = """
        {
          "queue": [
            {
              "id": "char_svrash:uniequip_002_svrash",
              "operatorId": "char_svrash",
              "moduleId": "uniequip_002_svrash",
              "currentLevel": 0,
              "targetLevel": 3,
              "priority": 1,
              "operator": { "name": "银灰", "rarity": 6, "profession": "近卫" },
              "module": {
                "id": "uniequip_002_svrash",
                "name": "雪境",
                "typeLabel": "X",
                "currentLevel": 0,
                "locked": true
              },
              "materials": [
                { "id": "30013", "name": "固源岩组", "needed": 6, "have": 1, "stillNeeded": 5, "craftable": true }
              ],
              "lmd": { "needed": 300000, "have": 500000, "stillNeeded": 0 },
              "isComplete": false,
              "progress": 17
            }
          ],
          "settings": { "autoSwitch": true, "notifyOnComplete": true },
          "smartStagesSynced": true,
          "smartStageCount": 1,
          "plan": {
            "mode": "all",
            "totalSanity": 48,
            "warnings": ["缺少 20 个数据增补仪，请通过保全派驻或活动获取"],
            "stages": [{ "stage": "1-7", "totalTimes": 8, "isOpen": true, "materials": [{ "name": "固源岩", "count": 25 }] }],
            "synthesisTree": [{ "id": "30013", "name": "固源岩组", "needed": 6, "have": 1, "stillNeeded": 5, "children": [] }]
          }
        }
        """.data(using: .utf8)!
        let queue = try JSONDecoder().decode(ModuleQueueResponse.self, from: queueJSON)
        #expect(queue.queue.count == 1)
        #expect(queue.queue[0].materials[0].craftable == true)
        #expect(queue.smartStagesSynced == true)
        #expect(queue.smartStageCount == 1)
        #expect(queue.plan?.stages?.first?.resolvedTimes == 8)
        #expect(queue.plan?.synthesisTree?.count == 1)

        let snapA = DashboardSnapshot(moduleQueue: queue.queue)
        let snapB = DashboardSnapshot(moduleQueue: [])
        #expect(snapA != snapB)
        #expect(snapA.moduleQueue.count == 1)
    }

    @Test("DropRecordSummary decodes timestamp and DashboardFormatter.formatFeedTime converts UTC to local HH:mm")
    func feedTimeFormatting() throws {
        let json = """
        {
          "records": [
            {
              "timestamp": "2026-12-31T13:15:22.456Z",
              "stage": "PR-C-2",
              "items": [{ "name": "医疗芯片组", "count": 1 }]
            }
          ]
        }
        """.data(using: .utf8)!
        let decoded = try JSONDecoder().decode(TodayDropsResponse.self, from: json)
        #expect(decoded.records?.first?.timestamp == "2026-12-31T13:15:22.456Z")

        var tzCal = Calendar(identifier: .gregorian)
        tzCal.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!

        #expect(DashboardFormatter.formatFeedTime("2026-12-31T13:15:22.456Z", calendar: tzCal) == "21:15")
        #expect(DashboardFormatter.formatFeedTime("2026-12-31T01:05:00Z", calendar: tzCal) == "09:05")
        #expect(DashboardFormatter.formatFeedTime("2026-12-31T21:48:10+08:00", calendar: tzCal) == "21:48")
        #expect(DashboardFormatter.formatFeedTime("2026-12-31 08:30:00", calendar: tzCal) == "08:30")
        #expect(DashboardFormatter.formatFeedTime("07:45", calendar: tzCal) == "07:45")
        #expect(DashboardFormatter.formatFeedTime(nil, calendar: tzCal) == "今日")
        #expect(DashboardFormatter.formatFeedTime("", calendar: tzCal) == "今日")
    }

    @Test("DashboardFeedBuilder extracts structured schedule actions and errors matching Web parity")
    func dashboardFeedExtractScheduleEvents() throws {
        let json = """
        {
          "taskResults": [
            { "id": "t1", "name": "基建换班", "state": "succeeded", "finishedAt": "2026-12-22T01:30:00.000Z" },
            { "id": "t2", "name": "公开招募", "state": "failed", "finishedAt": "2026-12-22T01:35:00.000Z" }
          ],
          "actions": [
            { "task": "刷图", "action": "fight", "status": "success", "stage": "1-7", "times": 3, "dropCount": 2 },
            { "task": "基建换班", "action": "infrast", "status": "success", "rewardCollected": true, "rotationApplied": true },
            { "task": "信用收支", "action": "mall", "status": "success", "visitedCount": 10, "creditCollected": true }
          ],
          "errors": [
            { "task": "公开招募", "error": "未识别到公招界面" }
          ]
        }
        """.data(using: .utf8)!
        let lastResult = try JSONDecoder().decode(JSONValue.self, from: json)
        let events = DashboardFeedBuilder.extractScheduleEvents(from: lastResult)

        #expect(events.count == 3)
        #expect(events[0].badge == "异常")
        #expect(events[0].tone == .danger)
        #expect(events[0].title == "公开招募")
        #expect(events[0].detail == "未识别到公招界面")
        #expect(events[0].timestamp == "2026-12-22T01:35:00.000Z")

        #expect(events[1].badge == "基建")
        #expect(events[1].tone == .success)
        #expect(events[1].title == "基建完成")
        #expect(events[1].detail == "收取产物 · 完成换班")
        #expect(events[1].timestamp == "2026-12-22T01:30:00.000Z")

        #expect(events[2].badge == "信用")
        #expect(events[2].tone == .success)
        #expect(events[2].title == "信用收支完成")
        #expect(events[2].detail == "访问 10 位好友 · 领取信用")
    }

    @Test("DashboardFeedBuilder merges live runs, drops, copilot clears, failed lastRun, and schedule events newest-first")
    func dashboardFeedBuildParity() throws {
        var tzCal = Calendar(identifier: .gregorian)
        tzCal.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!

        let execJSON = """
        {
          "isRunning": false,
          "lastResult": {
            "taskResults": [
              { "id": "t1", "name": "基建换班", "state": "succeeded", "finishedAt": "2026-12-22T01:20:00.000Z" }
            ],
            "actions": [
              { "task": "基建换班", "action": "infrast", "status": "success", "rewardCollected": true, "rotationApplied": true }
            ]
          }
        }
        """.data(using: .utf8)!
        let execution = try JSONDecoder().decode(ScheduleExecutionStatus.self, from: execJSON)

        let runJSON = """
        {
          "isRunning": false,
          "run": null,
          "lastRun": {
            "runId": "run-err-1",
            "state": "failed",
            "finishedAt": "2026-12-22T01:45:00.000Z",
            "error": { "code": "MAA_CONNECT_FAILED", "message": "连接设备失败" },
            "taskResults": [{ "name": "自动化任务", "status": "failed" }]
          }
        }
        """.data(using: .utf8)!
        let currentRun = try JSONDecoder().decode(CurrentRunSnapshot.self, from: runJSON)

        let dropsJSON = """
        {
          "records": [
            {
              "stage": "UR-8",
              "source": "copilot",
              "mode": "raid",
              "times": 1,
              "sanity": 18,
              "timestamp": "2026-12-22T01:40:00.000Z"
            },
            {
              "stage": "OS-9",
              "source": "fight",
              "times": 2,
              "sanity": 36,
              "drops": [{ "name": "化合切削液", "count": 2, "iconId": "31053" }],
              "timestamp": "2026-12-22T01:50:00.000Z"
            }
          ]
        }
        """.data(using: .utf8)!
        let drops = try JSONDecoder().decode(TodayDropsResponse.self, from: dropsJSON).records ?? []

        let snapshot = DashboardSnapshot(
            execution: execution,
            currentRun: currentRun,
            todayDrops: drops
        )

        let entries = DashboardFeedBuilder.build(snapshot: snapshot, calendar: tzCal)
        // Newest-first: OS-9 (09:50) -> failed lastRun (09:45) -> UR-8 (09:40) -> 基建 (09:20)
        #expect(entries.count == 4)
        #expect(entries[0].badge == "掉落")
        #expect(entries[0].title == "OS-9")
        #expect(entries[0].meta == "2 次 · 36 理智")
        #expect(entries[0].itemDetails.count == 1)
        #expect(entries[0].timeLabel == "09:50")
        #expect(entries[0].target == .drops)

        #expect(entries[1].badge == "异常")
        #expect(entries[1].tone == .danger)
        #expect(entries[1].title == "自动化任务")
        #expect(entries[1].detail == "连接设备失败")
        #expect(entries[1].timeLabel == "09:45")
        #expect(entries[1].target == .automation)

        #expect(entries[2].badge == "作业")
        #expect(entries[2].tone == .success)
        #expect(entries[2].title == "UR-8")
        #expect(entries[2].modeBadge == "突袭")
        #expect(entries[2].detail == "作业通关 · 18 理智")
        #expect(entries[2].timeLabel == "09:40")
        #expect(entries[2].target == .combat)

        #expect(entries[3].badge == "基建")
        #expect(entries[3].title == "基建完成")
        #expect(entries[3].detail == "收取产物 · 完成换班")
        #expect(entries[3].timeLabel == "09:20")
        #expect(entries[3].target == .automation)
    }

    @Test("DashboardFeedBuilder prefers live activeRun over stale schedule snapshot and omits 暂无材料明细")
    func dashboardFeedLivePreferenceAndEmptyFight() {
        let snapshot = DashboardSnapshot(
            execution: ScheduleExecutionStatus(
                isRunning: true,
                currentStep: 1,
                totalSteps: 7,
                currentTask: "理智作战",
                message: "正在执行: 理智作战 (2/7)"
            ),
            currentRun: CurrentRunSnapshot(
                run: AgentRun(
                    runId: "run-live-6",
                    operationId: "execute_schedule",
                    state: "running",
                    progress: AgentRunProgress(
                        currentTask: "领取奖励",
                        currentStep: 6,
                        totalSteps: 7,
                        message: "正在执行: 领取奖励 (6/7)"
                    )
                ),
                isRunning: true
            ),
            todayDrops: [
                DropRecordSummary(stage: "1-7", source: "fight", sanity: 6, itemName: "暂无材料明细")
            ]
        )

        let entries = DashboardFeedBuilder.build(snapshot: snapshot)
        #expect(entries.count == 2)
        #expect(entries[0].live == true)
        #expect(entries[0].badge == "运行")
        #expect(entries[0].title == "领取奖励")
        #expect(entries[0].detail == "第 6/7 步")

        #expect(entries[1].badge == "掉落")
        #expect(entries[1].title == "1-7")
        #expect(entries[1].detail == "刷图完成 · 6 理智")

        let masterySnap = DashboardSnapshot(
            mastery: MasteryQueueStatus(
                campaign: MasteryCampaign(status: "running", activeItemId: "m1"),
                activeItem: MasteryQueueItem(
                    id: "m1",
                    operatorId: "char_1035_wisdel",
                    operatorName: "维什戴尔",
                    skillIndex: 3,
                    skillName: "爆裂黎明",
                    targetLevel: 3,
                    confirmedLevel: 1,
                    startedLevel: 2,
                    phase: "training"
                )
            )
        )
        let masteryEntries = DashboardFeedBuilder.build(snapshot: masterySnap)
        #expect(masteryEntries.count == 1)
        #expect(masteryEntries[0].badge == "专精")
        #expect(masteryEntries[0].tone == .mastery)
        #expect(masteryEntries[0].detail == "M2 训练中")
    }
}
