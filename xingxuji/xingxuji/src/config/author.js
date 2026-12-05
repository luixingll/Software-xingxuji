export const author = Object.freeze({
  name: '星序集作者',
  role: '独立开发 · 星序集',
  introduction: Object.freeze([
    '星序集是我独立开发、永久免费开源的记录工具，无广告、无会员、无内购，全部功能开放使用。',
    '项目秉持纯粹分享的理念，代码开源，供大家自由学习、个人使用。',
    '软件优先本地存储，记录默认保存在你的本机设备上，可完全离线使用，不依赖任何云端服务。',
    '云同步为可选能力，仅在你主动开启后才会上传数据；云端按账号隔离，仅本人可读写。第三方平台免费额度存在上限，不承诺无限容量、永久在线；敏感记录建议使用纯本地模式。',
    '有能力的使用者，可自行部署后端、配置属于自己的 Supabase / ImageKit 服务，自主掌控数据与资源额度。',
    '本项目采用MIT开源协议，仅供个人学习、部署使用。',
  ]),
  email: () => atob('Mjg0NzE2MDY1OUBxcS5jb20='),
  wechat: 'gang_chat',
  repositoryUrl: 'https://github.com/luixingll/Software-xingxuji',
  emailSubject: '星序集 问题反馈',
  updatedOn: '2026-12-05',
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
