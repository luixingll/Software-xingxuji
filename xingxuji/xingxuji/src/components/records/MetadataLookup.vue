<script setup>
import { Capacitor, registerPlugin } from '@capacitor/core'
import { nextTick, onBeforeUnmount, reactive, ref } from 'vue'
import { Barcode, ChevronDown, Search } from 'lucide-vue-next'
import { appStore } from '../../stores/appStore.js'
import { isbn13, namesText } from '../../lib/mediaMetadataFields.js'
import { lookupJisuBook, lookupMetadata, searchOwnedMetadata } from '../../repository/mediaMetadata.js'

const props=defineProps({kind:String,editing:Boolean,recordId:String,busy:Boolean})
const emit=defineEmits(['select','manual'])
const expanded=ref(!props.editing),local=ref(false),query=ref(''),queryField=ref(),link=ref(false)
const inputs=reactive({title:'',people:'',genre:''})
const candidates=ref([]),working=ref(false),looked=ref(false),error=ref('')
const waitingForBook=ref(false)
const scanning=ref(false),video=ref(),imageInput=ref()
const nativeScanning=ref(false)
const androidScanner=Capacitor.getPlatform()==='android' && Capacitor.isPluginAvailable('IsbnScanner')
  ? registerPlugin('IsbnScanner')
  : null
let revision=0, scanner, scanTimer
const book=props.kind==='book'

function reset(mode){
  revision++
  local.value=mode
  error.value=''
  looked.value=false
  working.value=false
  waitingForBook.value=false
  candidates.value=[]
}
async function search(input=query.value) {
  if(working.value||props.busy||(!local.value&&!input.trim()))return
  stopCamera()
  const current=++revision
  working.value=true
  waitingForBook.value=false
  looked.value=false
  error.value=''
  candidates.value=[]
  try{
    let result
    if(local.value) result=await searchOwnedMetadata(props.kind,inputs,props.recordId)
    else if(book) result=await lookupJisuBook(input,()=>{
      if(current===revision) waitingForBook.value=true
    })
    else result=await lookupMetadata(props.kind,input,items=>{
      if(current===revision){waitingForBook.value=true;candidates.value=items}
    })
    if(current!==revision)return
    if(book&&!local.value&&result[0]&&!result[0].preview) applyCandidate(result[0])
    else {candidates.value=result;looked.value=true}
  }catch(cause){
    if(current===revision){candidates.value=[];error.value=cause.message||'检索暂不可用。';looked.value=true}
  }finally{if(current===revision){working.value=false;waitingForBook.value=false}}
}
function applyCandidate(candidate) {
  emit('select',candidate,{local:local.value})
  candidates.value=[]
  looked.value=false
  if(props.editing) expanded.value=false
}
async function pick(candidate) {
  if(props.busy||working.value)return
  if(!book||local.value||!candidate.preview){
    applyCandidate(candidate)
    return
  }
  const current=++revision
  working.value=true
  waitingForBook.value=true
  error.value=''
  try{
    const [details]=await lookupJisuBook(candidate.isbn)
    if(current!==revision)return
    if(!details){
      error.value='未找到这个 ISBN 的详情，可以换一个版本或手动填写。'
      return
    }
    applyCandidate(details)
  }catch(cause){
    if(current===revision) error.value=cause.message||'图书详情暂不可用。'
  }finally{
    if(current===revision){working.value=false;waitingForBook.value=false}
  }
}
async function changeInput(asLink) {
  reset(false)
  link.value=asLink
  query.value=''
  await nextTick()
  queryField.value?.focus()
}
function stopCamera(){
  clearTimeout(scanTimer)
  scanner?.stop()
  scanner=null
  scanning.value=false
}
async function scanned(code) {
  const isbn=isbn13(code)
  if(!isbn)return false
  stopCamera()
  link.value=false
  query.value=isbn
  await search(isbn)
  return true
}
async function decodeImage(blob){
  const url=URL.createObjectURL(blob)
  try{
    const {BrowserMultiFormatReader}=await import('@zxing/browser')
    const code=await new BrowserMultiFormatReader().decodeFromImageUrl(url)
    if(!await scanned(code.getText())) throw new Error()
  }catch{error.value='没识别到 ISBN。请对准书背的条码，或直接输入书号。'}
  finally{URL.revokeObjectURL(url)}
}
async function scan() {
  if(working.value||props.busy||scanning.value||nativeScanning.value)return
  reset(false)
  if(androidScanner){
    const current=revision
    nativeScanning.value=true
    try {
      const {isbn}=await androidScanner.scan()
      if(current===revision && isbn) await scanned(isbn)
    } catch(cause) {
      if(current===revision) error.value=cause.message||'相机暂不可用，可以选择条码照片或输入 ISBN。'
    } finally {
      nativeScanning.value=false
    }
    return
  }
  if(appStore.platform.native){
    try{
      const {Camera}=await import('@capacitor/camera')
      const photo=await Camera.takePhoto({quality:95,saveToGallery:false})
      if(photo.webPath)await decodeImage(await (await fetch(photo.webPath)).blob())
    }catch(cause){
      if(!/cancel/i.test(cause?.message||''))error.value='相机暂不可用，可以选择条码照片或输入 ISBN。'
    }
    return
  }
  if(!navigator.mediaDevices?.getUserMedia){imageInput.value.click();return}
  scanning.value=true
  await nextTick()
  try{
    const {BrowserMultiFormatReader}=await import('@zxing/browser')
    if(!scanning.value)return
    const control=await new BrowserMultiFormatReader().decodeFromConstraints(
      {video:{facingMode:{ideal:'environment'}},audio:false},video.value,(code,_,running)=>{
        if(!code || !scanning.value || !isbn13(code.getText()))return
        running.stop()
        void scanned(code.getText())
      })
    if(!scanning.value){control.stop();return}
    scanner=control
    scanTimer=setTimeout(()=>{stopCamera();error.value='暂未读到条码，可以选择照片或输入 ISBN。'},25_000)
  }catch{stopCamera();error.value='相机暂不可用，可以选择条码照片或输入 ISBN。'}
}
function readFile(event){
  const file=event.target.files?.[0]
  event.target.value=''
  if(file)void decodeImage(file)
}
function onEnter(event){if(!event.isComposing){event.preventDefault();void search()}}
onBeforeUnmount(()=>{revision++;stopCamera()})
</script>

<template>
  <section class="edit-sheet-section metadata-lookup" aria-label="检索添加">
    <button v-if="editing" type="button" class="metadata-toggle" :aria-expanded="expanded" @click="expanded=!expanded;if(!expanded)stopCamera()">
      <span>重新检索元数据</span><ChevronDown :size="17" :class="{reversed:expanded}" aria-hidden="true"/>
    </button>
    <h3 v-else>检索添加</h3>
    <template v-if="expanded">
      <div class="metadata-mode" aria-label="检索范围">
        <button type="button" class="edit-choice" :aria-pressed="!local" @click="reset(false)">联网补全</button>
        <button type="button" class="edit-choice" :aria-pressed="local" @click="reset(true);stopCamera()">本地档案</button>
      </div>
      <div v-if="local" class="metadata-local" @keydown.enter="onEnter">
        <label>标题<input v-model="inputs.title" class="field" maxlength="100" :placeholder="book?'书名或 ISBN':'片名或原名'"/></label>
        <label>人物<input v-model="inputs.people" class="field" maxlength="100" :placeholder="book?'作者或译者':'导演或演员'"/></label>
        <label>类型<input v-model="inputs.genre" class="field" maxlength="100" placeholder="类型或分类"/></label>
        <button type="button" class="btn btn-primary" :disabled="working||busy||!Object.values(inputs).some(s=>s.trim())" @click="search()">检索本地</button>
      </div>
      <template v-else>
        <div class="metadata-query">
          <input ref="queryField" v-model="query" class="field" maxlength="160" aria-label="元数据检索内容"
            :placeholder="link?'粘贴商品或条目链接':book?'书名或 ISBN':'片名、导演或演员'" @keydown.enter="onEnter"/>
          <button type="button" class="btn btn-primary" :disabled="!query.trim()||working||busy" @click="search()">
            <Search :size="16" aria-hidden="true"/>检索
          </button>
        </div>
        <div v-if="book" class="metadata-scan-actions">
          <button type="button" class="text-button" :disabled="working||busy||nativeScanning" @click="scanning?stopCamera():scan()">
            <Barcode :size="17" aria-hidden="true"/>{{ scanning?'关闭相机':'扫 ISBN' }}
          </button>
          <button v-if="androidScanner||scanning||error" type="button" class="text-button" :disabled="working||busy||nativeScanning" @click="stopCamera();imageInput.click()">选择条码照片</button>
          <input ref="imageInput" type="file" class="sr-only" accept="image/*" aria-label="条码照片" @change="readFile"/>
        </div>
        <video v-if="scanning" ref="video" class="metadata-video" playsinline muted aria-label="ISBN 扫描取景"></video>
      </template>
      <p v-if="working" class="muted" role="status">{{ waitingForBook?'正在补全图书资料…':'正在检索…' }}</p>
      <p v-else-if="error" class="status-error" role="status">{{ error }}</p>
      <p v-else-if="looked&&!candidates.length" class="muted" role="status">{{ local?'本机没有匹配的档案。':'没有匹配的元数据。' }}</p>
      <ul v-if="candidates.length" class="metadata-results" aria-label="候选条目">
        <li v-for="item in candidates" :key="item.id??item.isbn??item.ext_id">
          <button type="button" :disabled="busy||working" @click="pick(item)">
            <strong>{{ item.title }}</strong>
            <small>{{ [item.author||item.director||namesText(item.cast),item.published_date||item.year,item.isbn].filter(Boolean).join(' · ') }}</small>
            <span aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
      <div v-if="looked&&!candidates.length" class="metadata-exits">
        <button v-if="book" type="button" class="btn btn-quiet" @click="changeInput(false)">改用 ISBN</button>
        <button type="button" class="btn btn-quiet" @click="changeInput(true)">粘贴{{ book?'商品':'条目' }}链接</button>
        <button type="button" class="btn btn-quiet" @click="emit('manual')">手动填写并补录</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.metadata-lookup h3 {font-size:15px;font-weight:650;color:var(--heading)}
.metadata-toggle,.metadata-query,.metadata-mode,.metadata-scan-actions,.metadata-exits {display:flex;align-items:center;gap:8px}
.metadata-toggle {justify-content:space-between;min-height:32px;text-align:start;font-weight:620}
.metadata-toggle .reversed {transform:rotate(180deg)}
.metadata-mode,.metadata-exits,.metadata-scan-actions {flex-wrap:wrap}
.metadata-query input {flex:1;min-width:0}
.metadata-query .btn {flex:none;min-height:44px}
.metadata-scan-actions .text-button {display:inline-flex;align-items:center;gap:6px;min-height:36px}
.metadata-local {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:end}
.metadata-local label {display:grid;gap:4px;min-width:0}
.metadata-local button {min-height:44px}
.metadata-lookup p {font-size:13px}
.metadata-results {display:grid;gap:6px}
.metadata-results button {width:100%;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;text-align:start;
  padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface-alt)}
.metadata-results strong,.metadata-results small {grid-column:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.metadata-results small {font-size:12px;color:var(--muted)}
.metadata-results span {grid-column:2;grid-row:1/3;align-self:center;color:var(--accent)}
.metadata-video {width:100%;max-height:220px;object-fit:cover;background:#14101c;border-radius:10px}
</style>
