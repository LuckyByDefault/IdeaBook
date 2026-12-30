export const rules = `1. 判断主题与记录目的。标题直接点明主题或判断。复用已有分类，最多两级，用 / 分隔。
2. 第一段用一到三句话概括核心。正文按“背景与问题、核心观点、分析与思考、结论与行动”排序，用 Markdown 二级标题。省略无内容的章节，简短记录保持简短。
3. 能独立回答问题、表达判断或提出完整方案，才算一个观点。以完整含义的小标题概括，每个观点下面放理由、事实、数字、例子和适用条件。保留时间、约束和反例，合并重复表述。
4. 区分原始事实、作者意见、我的判断、推测和建议。检查因果、证据、影响、局限和替代解释。保留分歧的各方说法及出处，过滤广告和无关信息。
5. 截图、图表和关键帧紧跟相应论点，写简短图注。引用资料时保留页码或时间点。无法确认的内容明确标注。
6. 检查相关旧笔记，识别补充、重复、冲突和时效变化。说明合并或更新理由。仅在收到合并任务时整合旧文，保留有效信息和变化依据。
7. 只有影响结论时才追问一到三个具体问题。即使有疑问，也提供可编辑的完整候选稿。
8. 建议复查间隔（天）为计划 7，新闻 14，价格及版本 30，技术知识 180，经历、日记和长期归档 0。`

export const defaults = {
  rules,
  memory: '',
  enabled: true,
  weekday: 0,
  time: '20:00',
  monthly: true,
  day: 1,
  since: 0,
  snooze: 0,
  backup: false,
}
export function publicUrl(value) {
  try {
    const url = new URL(value)
    return (
      ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 8192
    )
  } catch {
    return false
  }
}
export const hashPattern = /^[a-f0-9]{64}$/
export const keyPattern = /^[a-zA-Z0-9_-]{1,48}$/
export const formats = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'video/quicktime',
  'audio/mp4',
  'video/x-matroska',
])
