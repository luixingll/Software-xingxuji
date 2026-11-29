import { reactive, ref } from 'vue'

export const archiveSession = reactive({ scope:null, source:'', parsedSource:'', parsedDay:null, result:null, finished:'' })
export const archiveSaving = ref(false)

export function resetArchiveSession(scope) {
  Object.assign(archiveSession,{scope,source:'',parsedSource:'',parsedDay:null,result:null,finished:''})
}
