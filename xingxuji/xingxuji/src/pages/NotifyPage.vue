<script setup>
import { Bell } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import { appStore } from '../stores/appStore.js'
import { cloudAuthAvailable } from '../lib/supabase.js'
import { notificationSettings as settings, notifyOwner, wechatAvailable, notifyError, notifyFeedback, notifyCloudPending,
  failedNotices, failureLogs, noticeLogs, localNoticeLogs, notifyBusy, notifyLoaded, changeNotificationSettings,
  performWechatAction, loadNotificationSettings } from '../lib/notifications.js'
import { browserNoticeLogs, nativeReminderSchedule, localReminderError, localReminderPlanning, requestLocalReminderPermission,
  scheduleLocalReminderTest } from '../lib/localReminderRuntime.js'

const webhook = ref(''), dialog = ref(null), localPermission = ref('')
const showFailures = ref(false)
const localTesting = ref(false)
const rows = computed(() => showFailures.value ? failureLogs.value :
  [...noticeLogs.value,...localNoticeLogs.value,...browserNoticeLogs.value].sort((a,b)=>b.created_at.localeCompare(a.created_at)))
const formatter = new Intl.DateTimeFormat('zh-CN',{ timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })
const scheduleFormatter = new Intl.DateTimeFormat('zh-CN',{ timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })
const time = value => value ? formatter.format(new Date(value)) : '—'
const names = { todo:'待办任务',habit:'习惯打卡',digest:'今日摘要',test:'连接测试',local:'本地提醒' }
const states = { failed:'发送失败',skipped:'已跳过' }
const history = ref(null)

async function setValue(key, event) {
  const input = event.currentTarget
  if (input.type === 'time' && !input.value) { input.value = settings.value[key]; return }
  const value = input.type === 'checkbox' ? input.checked : input.value
  if (value === true && (key === 'local_fallback' || key === 'enabled' && settings.value.local_fallback)) void authorizeLocal()
  if (!await changeNotificationSettings({[key]:value})) {
    if (input.type==='checkbox') input.checked = settings.value[key]
    else input.value = settings.value[key]
  }
}

async function authorizeLocal(openSettings = false) {
  localPermission.value = ''
  try {
    const allowed = await requestLocalReminderPermission({ openSettings })
    if (!allowed) localPermission.value = '请允许星序集发送通知。'
    else if (openSettings && appStore.platform.mobileOS !== 'android') localPermission.value = '系统通知已允许。'
  } catch (error) { localPermission.value = error.message || '无法打开通知设置，请重试。' }
}

async function testLocal() {
  localTesting.value = true
  localPermission.value = '正在发送测试通知…'
  try {
    const { scheduled, exact } = await scheduleLocalReminderTest()
    if (!scheduled) localPermission.value = '测试未排程，请重试。'
    else if (!exact) localPermission.value = '测试已排程。精确定时未授权，通知可能延后。'
    else localPermission.value = '请切到后台，约 10 秒后查看测试通知。'
  } catch (error) { localPermission.value = error.message || '暂时无法安排测试通知。' }
  finally { localTesting.value = false }
}

async function bindRobot() {
  const value = webhook.value.trim()
  if (!value) return
  webhook.value = ''
  await performWechatAction('bind',{webhook:value})
}

async function unlink() {
  dialog.value.close()
  await performWechatAction('unlink')
}

watch(notifyOwner,()=>{webhook.value='';localPermission.value='';showFailures.value=false;dialog.value?.close()})
</script>

<template>
  <section class="notify-page grid gap-4" aria-labelledby="notify-page-heading">
    <PageHeader :eyebrow-icon="Bell" eyebrow-text="通知与提醒" title="通知与提醒" title-id="notify-page-heading"
      subtitle="给今天的待办和习惯留一个提醒。" show-back back-label="设置" :back-to="appStore.localArchive ? '/settings' : '/profile#preferences'" />
    <a v-if="failedNotices" href="#notify-history" class="panel p-3 notify-link"
      @click.prevent="showFailures=true; history?.scrollIntoView()">最近有 {{ failedNotices }} 条提醒未送达 · 点击查看</a>
    <p v-if="settings.paused && wechatAvailable" class="status-error" role="alert">微信通道异常已暂停，请检查机器人是否还在群里。</p>
    <p v-if="notifyError" class="status-error" role="alert">{{ notifyError }}</p>
    <p v-else-if="notifyFeedback" class="status-success" role="status">{{ notifyFeedback }}</p>
    <p v-if="notifyCloudPending" class="muted" role="status">设置已在本机保存。联网后会同步给微信提醒，或点下方「刷新」重试。</p>
    <p v-if="!notifyLoaded" class="muted" role="status">正在读取提醒设置…</p>

    <section class="panel notify-card">
      <label class="notify-switch"><input type="checkbox" role="switch" :checked="settings.enabled" :disabled="notifyBusy || !notifyLoaded"
        @change="setValue('enabled',$event)" /> 开启提醒</label>
      <label v-if="wechatAvailable" class="notify-switch"><input type="checkbox" role="switch" :checked="settings.wechat_enabled"
        :disabled="notifyBusy || !settings.webhook_tail" @change="setValue('wechat_enabled',$event)" /> 开启微信提醒</label>
      <p v-if="appStore.platform.native && notifyLoaded && !wechatAvailable" class="muted">
        {{ cloudAuthAvailable ? '使用微信提醒前，请在「设置 → 云同步」登录当前档案并启用同步。'
          : '此安装包未配置云服务。系统通知可在本机使用，微信消息需要已接通云服务的版本。' }}
      </p>
      <div v-if="wechatAvailable && !settings.wechat_enabled && !settings.webhook_tail" class="notify-walkthrough">建群 → 加机器人 → 粘贴地址</div>
    </section>

    <section v-if="wechatAvailable" class="panel notify-card" :class="{'notify-off':!settings.wechat_enabled}">
      <h2>企业微信群机器人</h2>
      <p v-if="settings.webhook_tail" class="muted">{{ settings.last_test_at ? `已连接 · 上次测试 ${time(settings.last_test_at)} 成功` : '地址已保存 · 等待测试' }}</p>
      <form class="notify-bind" @submit.prevent="bindRobot">
        <label class="field">Webhook 地址或 key<input v-model="webhook" type="password" autocomplete="off" maxlength="500"
          spellcheck="false" :placeholder="settings.webhook_tail ? `••••••${settings.webhook_tail}` : '粘贴机器人的完整地址或 key'" /></label>
        <button type="submit" class="btn btn-quiet" :disabled="notifyBusy || !webhook.trim()">保存绑定</button>
      </form>
      <div v-if="settings.webhook_tail" class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary" :disabled="notifyBusy" @click="performWechatAction('test')">发送测试消息</button>
        <button type="button" class="btn btn-quiet" :disabled="notifyBusy" @click="dialog.showModal()">解绑机器人</button>
      </div>
      <details><summary>如何获取</summary><p class="muted">用企业微信电脑端打开接收通知的群，在群设置添加群机器人或自定义消息推送，再复制 Webhook 地址。</p></details>
      <details><summary>手机群里有消息，但没有弹窗</summary>
        <p class="muted">在手机企业微信开启「接收新消息通知」和「手机始终接收通知」，并确认这个群未开启消息免打扰。再到手机系统中打开企业微信的横幅和锁屏通知，检查勿扰模式是否限制提醒。</p>
      </details>
    </section>

    <section class="panel notify-card" :aria-disabled="!notifyLoaded">
      <h2>提醒范围与时间</h2>
      <div class="notify-grid">
        <label v-for="[key,label] in [['notify_todo','今日待办'],['notify_habit','习惯打卡']]" :key="key" class="notify-switch">
          <input type="checkbox" role="switch" :checked="settings[key]" :disabled="notifyBusy || !notifyLoaded" @change="setValue(key,$event)" /> {{ label }}
        </label>
        <label class="field">默认提醒时间
          <input type="time" :value="settings.default_time" required step="60" :disabled="notifyBusy || !notifyLoaded" @change="setValue('default_time',$event)" />
        </label>
      </div>
      <p class="muted">时间按北京时间计算。微信在默认提醒时间发送今日摘要。待办和习惯按各自设定的时间提醒，同一分钟的事项合并发送。</p>
    </section>

    <section class="panel notify-card" aria-labelledby="local-notification-title">
      <h2 id="local-notification-title">本地通知</h2>
      <label class="notify-switch"><input type="checkbox" role="switch" :checked="settings.local_fallback" :disabled="notifyBusy || !notifyLoaded"
        @change="setValue('local_fallback',$event)" /> 开启本地通知</label>
      <div class="notify-local-actions">
        <button type="button" class="btn btn-quiet" @click="authorizeLocal(true)">
          {{ appStore.platform.mobileOS==='android' ? '通知设置' : '允许通知' }}
        </button>
        <button v-if="appStore.platform.native" type="button" class="btn btn-quiet" :disabled="localTesting || localReminderPlanning"
          @click="testLocal">测试通知</button>
      </div>
      <p v-if="localPermission" class="muted" role="status">{{ localPermission }}</p>
      <p v-if="localReminderPlanning" class="muted" role="status">正在更新系统提醒…</p>
      <p v-else-if="localReminderError" class="muted" role="status">{{ localReminderError }}</p>
      <template v-else-if="nativeReminderSchedule">
        <p class="muted tabular-nums">{{ Number.isFinite(nativeReminderSchedule.next)
          ? '下次本地提醒 ' + scheduleFormatter.format(nativeReminderSchedule.next)
          : nativeReminderSchedule.waiting ? '正在等待系统投递。' : '暂无待发的本地提醒。' }}</p>
        <p v-if="nativeReminderSchedule.canPopup === false" class="muted">请在「通知设置」中允许悬浮通知。</p>
        <p v-else-if="!nativeReminderSchedule.exact" class="muted">请在「通知设置」中允许精确定时，避免提醒延后。</p>
      </template>
      <small v-if="appStore.platform.mobileOS==='android'" class="muted notify-local-help">
        开启本地通知后，请在最近任务中锁定星序集，避免清理后台时中断提醒。
      </small>
    </section>

    <section id="notify-history" ref="history" class="panel notify-card">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2>{{ showFailures ? '近七天未送达记录' : '今日推送记录' }}</h2>
        <button v-if="showFailures" type="button" class="btn btn-quiet" @click="showFailures=false">返回今日记录</button>
        <button v-if="wechatAvailable || notifyCloudPending" type="button" class="btn btn-quiet" :disabled="notifyBusy" @click="loadNotificationSettings({keep:true})">刷新</button>
      </div>
      <p v-if="!rows.length" class="muted">{{ showFailures ? '近七天没有未送达记录。' : '今天还没有提醒记录。' }}</p>
      <ul class="notify-history">
        <li v-for="row in rows" :key="row.id">
          <span class="muted tabular-nums">{{ showFailures ? row.send_date.slice(5) : '' }} {{ time(row.created_at) }}</span>
          <div class="min-w-0"><strong>{{ names[row.notify_type] }}</strong><p class="notify-title">{{ row.title }}</p>
            <small v-if="row.error_msg || row.deferred_reason" class="muted">{{ [row.deferred_reason,row.error_msg].filter(Boolean).join(' · ') }}</small></div>
          <div><span>{{ row.status === 'sent' ? (row.notify_type === 'local' ? '已交给系统' : '已发到群') : states[row.status] }}</span><button v-if="row.status==='failed' && row.retryable" class="btn btn-quiet"
            type="button" :disabled="notifyBusy" @click="performWechatAction('retry',{id:row.id})">重试</button></div>
        </li>
      </ul>
    </section>
    <footer class="muted notify-footer">
      <p v-if="wechatAvailable">微信按已同步的事项发送今日摘要和文本提醒，可直接在群里阅读。</p>
      <p>本地提醒须获系统授权。手机 App 会预先调度，电脑和网页在运行中检查。</p>
    </footer>
    <dialog ref="dialog" class="panel backup-dialog" aria-labelledby="notify-unlink-title">
      <h2 id="notify-unlink-title">解绑企业微信群机器人？</h2><p>确认后会清除已保存的地址并关闭微信提醒。</p>
      <div class="flex gap-2"><button class="btn btn-quiet" type="button" @click="dialog.close()">取消</button>
        <button type="button" class="btn btn-danger" @click="unlink">确认解绑</button></div>
    </dialog>
  </section>
</template>

<style scoped>
.notify-page { max-width: 780px; }
.notify-card { padding: clamp(14px,3vw,22px); display: grid; gap: 10px; }
.notify-card h2 { font-size: 16px; font-weight: 700; }
.notify-switch,.notify-card :is(.btn,input,select),.notify-link,.notify-card summary { min-height: 44px; }
.notify-switch,.notify-link,.notify-card summary { display: flex; align-items:center; gap: 8px; }
.notify-card input[type='checkbox'] { min-height: auto; }
.notify-card details p { padding-inline-start: 6px; }
.notify-off h2,.notify-walkthrough { color: var(--muted); }
.notify-bind,.notify-grid { display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 10px; }
.notify-bind { grid-template-columns: minmax(0,1fr) auto; align-items:end; }
.notify-local-actions { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,7rem),1fr)); gap:10px; }
.notify-local-help { font-size:.8rem; line-height:1.6; }
.notify-history { display:grid; gap: 8px; }
.notify-history li { display: grid; grid-template-columns: 48px minmax(0,1fr) auto; gap: 8px; border-top: 1px solid var(--line); padding-top: 8px; }
.notify-history li > div:last-child { display:flex; flex-direction:column; align-items:flex-end; }
.notify-title { white-space:pre-line; overflow-wrap:anywhere; }
.notify-footer { padding-bottom: var(--sx-safe-bottom); }
@media(max-width:420px) { .notify-bind { grid-template-columns:minmax(0,1fr); } }
</style>
