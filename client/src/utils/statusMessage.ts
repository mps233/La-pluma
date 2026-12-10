export type StatusMessageType = 'success' | 'error' | 'warning' | 'info' | 'default'

interface StatusVisualConfig { className: string; dotColor: string; pulseRgb: string }

const STATUS_VISUAL_CONFIG: Record<StatusMessageType, StatusVisualConfig> = {
  success: { className: 'status-success', dotColor: 'var(--app-success)', pulseRgb: 'var(--app-success-rgb)' },
  error: { className: 'status-danger', dotColor: 'var(--app-danger)', pulseRgb: 'var(--app-danger-rgb)' },
  warning: { className: 'status-warning', dotColor: 'var(--app-warning)', pulseRgb: 'var(--app-warning-rgb)' },
  info: { className: 'status-info', dotColor: 'var(--app-info)', pulseRgb: 'var(--app-info-rgb)' },
  default: { className: 'status-neutral', dotColor: 'var(--app-text-soft)', pulseRgb: 'var(--app-text-soft-rgb)' },
}

const RULES: Array<[StatusMessageType, string[]]> = [
  ['error', ['失败', '错误', '已经存在', '重复', '不存在', '无效', '未找到', '请输入']],
  ['success', ['成功', '完成', '已保存', '已连接', '已启用', '已安装', '已更新', '已同步', '已添加', '已删除', '已复制', '已导入', '已导出', '已创建', '已启动', '已发送', '已应用', '已恢复']],
  ['warning', ['警告', '注意', '取消', '终止', '停止', '禁用', '断开']],
  ['info', ['正在', '获取', '搜索']],
]

export function detectStatusMessageType(message: string): StatusMessageType {
  if (!message) return 'default'
  const lower = message.toLowerCase()
  for (const [type, words] of RULES) if (words.some(w => lower.includes(w))) return type
  return 'default'
}

export const getStatusVisualConfig = (type: StatusMessageType): StatusVisualConfig =>
  STATUS_VISUAL_CONFIG[type] ?? STATUS_VISUAL_CONFIG.default
