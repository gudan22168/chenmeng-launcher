import {parentPort,workerData} from 'node:worker_threads'
import {lstatSync} from 'node:fs'
import path from 'node:path'
import {metadata} from './mod-manager.mjs'

const {dir,rows}=workerData
for(const row of rows){
  try{
    const file=path.join(dir,row.file)
    const stat=lstatSync(file)
    if(!stat.isFile()||stat.size>=64*1024*1024)continue
    const data=metadata(file)
    if(data.modId)row.id=String(data.modId).slice(0,120)
    if(data.localVersion && !data.localVersion.startsWith('$'))row.version=String(data.localVersion).slice(0,120)
  }catch{}
}
parentPort.postMessage(rows)
