export const author = Object.freeze({
  name: '星序集作者',
  role: '独立开发 · 星序集',
  introduction: '星序集是我给自己搭的记录站。云版本目前是免费额度，注册名额有限；想长期用可以去我的 GitHub 仓库下载本地版。如果你也在用它，欢迎随时告诉我哪里不好用。',
  email: () => atob('Mjg0NzE2MDY1OUBxcS5jb20='),
  wechat: 'gang_chat',
  repository: 'xingxuji',
  repositoryUrl: 'https://github.com/luixingll/xingxuji',
  emailSubject: '星序集 问题反馈',
  updatedMonth: '2026.11',
  feedbackHeading: '遇到问题？按这个格式告诉我，我修得更快',
  dataNote: '数据归属你自己，可随时在设置中导出',
})

export function authorFeedbackTemplate(version) {
  return [
    `版本：${version}（网页 / App）`,
    '页面：例如 万象留痕 → 远途撷风',
    '操作：我做了什么',
    '期望：本来应该怎样',
    '实际：现在是什么样',
    '截图：有 / 无',
  ].join('\n')
}
