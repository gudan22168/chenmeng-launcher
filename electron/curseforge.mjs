import {promises as fs} from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {networkFetch} from './sources.mjs'
import {userAgent} from './version.mjs'
import {hashFile,inside,mapLimit,requireHTTPS} from './util.mjs'
import {safeTarget} from './content.mjs'

const edge='https://edge.forgecdn.net',mirror='https://mod.mcimirror.top'
const classes=new Map([[6,['mods','mc-mods','jar']],[12,['resourcepacks','texture-packs','zip']],[6552,['shaderpacks','shaders','zip']]])
const label=f=>'项目 '+f.projectID+' / 文件 '+f.fileID

async function query(route,body,signal,key){
  const base=key?'https://api.curseforge.com/v1':mirror+'/curseforge/v1'
  const headers={'Content-Type':'application/json','User-Agent':userAgent}
  if(key)headers['x-api-key']=key
  for(let attempt=0;attempt<2;attempt++){
    signal.throwIfAborted()
    let response
    try{
      response=await networkFetch(base+route,{method:'POST',body:JSON.stringify(body),redirect:'error',headers,
        signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])})
      if(!response.ok)throw Error('HTTP '+response.status)
      const chunks=[]
      let size=0
      for await(const chunk of response.body){
        size+=chunk.length
        if(size>16*1024**2)throw Error('响应超过 16 MiB')
        chunks.push(chunk)
      }
      const json=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const list=Array.isArray(json)?json:json?.data
      if(!Array.isArray(list))throw Error('缺少文件或项目列表')
      return list
    }catch(e){
      await response?.body?.cancel().catch(()=>{})
      signal.throwIfAborted()
      if(attempt || (response && response.status<500)){
        const detail=e.cause?.code==='EACCES'?'网络访问被拒绝，请检查启动器的联网权限':
          e.name==='TimeoutError'?'请求超时':e instanceof SyntaxError?'服务未返回有效 JSON':String(e.message).slice(0,160)
        throw Error('CurseForge '+(key?'官方接口':'MCIM 镜像')+'查询'+(body.fileIds?'文件':'项目')+'失败（ID '+Object.values(body)[0][0]+' 等）：'+detail)
      }
      await delay(800,null,{signal})
    }
  }
}

// Only the first request to the official edge host can receive credentials.
export async function officialDownload(url,options,key){
  const parsed=requireHTTPS(url)
  if(parsed.origin!==edge||!parsed.pathname.startsWith('/files/'))return networkFetch(url,options)
  const response=await networkFetch(url,{...options,redirect:'manual',headers:{...options.headers,'x-api-key':key}})
  if(response.status<300 || response.status>=400)return response
  await response.body?.cancel().catch(()=>{})
  const location=response.headers.get('location')
  if(!location)throw Error('CurseForge 下载重定向缺少地址')
  const next=requireHTTPS(new URL(location,parsed).href)
  if(!next.hostname.endsWith('.forgecdn.net')||next.port)throw Error('CurseForge 返回了未知的下载域名')
  return networkFetch(next.href,options)
}

function fileInfo(ref,file,project,key){
  if(!file||!project)throw Error('CurseForge 没有返回指定版本（'+label(ref)+'），请稍后重试或确认文件仍在发布')
  if(file.modId!==ref.projectID || file.gameId!==432 || project.gameId!==432)throw Error('CurseForge 项目与文件不匹配：'+label(ref))
  const type=classes.get(project.classId)
  if(!type)throw Error('CurseForge 暂不支持此内容类别 '+project.classId+'（'+label(ref)+'）')
  const [folder,category,extension]=type,name=file.fileName
  if(typeof name!=='string'||name.length>240||/[\\/<>"|?*]/.test(name)||!name.toLowerCase().endsWith('.'+extension))throw Error('CurseForge 文件名或扩展名无效：'+label(ref))
  inside('/validation',name)
  const sha1=file.hashes?.find?.(h=>(h?.algo??h?.type)===1)?.value
  if(typeof sha1!=='string'||!/^[0-9a-f]{40}$/i.test(sha1)||!Number.isSafeInteger(file.fileLength)||file.fileLength<=0||file.fileLength>2*1024**3)
    throw Error('CurseForge 文件缺少可信的 SHA-1 或大小无效：'+label(ref))
  const slug=typeof project.slug==='string' && /^[\w-]{1,180}$/.test(project.slug)?project.slug:null
  const page='https://www.curseforge.com/'+(slug?'minecraft/'+category+'/'+slug:'projects/'+ref.projectID)+'/files/'+ref.fileID
  let url=''
  if(file.downloadUrl && project.allowModDistribution!==false && file.isAvailable!==false){
    const parsed=requireHTTPS(file.downloadUrl)
    if(![edge,'https://mediafilez.forgecdn.net',...(!key?[mirror]:[])].includes(parsed.origin)||!parsed.pathname.startsWith('/files/'))
      throw Error('CurseForge 返回了未知的下载域名或路径：'+label(ref))
    if(!key && parsed.origin===edge)parsed.hostname=new URL(mirror).hostname
    url=parsed.href
  }
  return {...ref,path:folder+'/'+name,hashes:{sha1:sha1.toLowerCase()},fileSize:file.fileLength,url,page}
}

async function installedFiles(directory){
  const manifest=await safeTarget(directory,'minecraftinstance.json')
  const stat=await fs.lstat(manifest).catch(()=>null)
  if(!stat?.isFile()||stat.size>32*1024**2)throw Error('请选择含 minecraftinstance.json 的 CurseForge 客户端实例目录（配置不超过 32 MiB）')
  let entries
  try{entries=JSON.parse((await fs.readFile(manifest,'utf8')).replace(/^\uFEFF/,'')).installedAddons}catch{}
  if(!Array.isArray(entries))throw Error('CurseForge 实例文件中缺少 installedAddons 列表')
  const index=new Map(entries.filter(e=>e?.installedFile).map(e=>[e.installedFile.id,e]))
  return async ref=>{
    const entry=index.get(ref.fileID)
    if(entry?.addonID!==ref.projectID)throw Error('CurseForge 本地实例缺少指定版本（'+label(ref)+'），请确认整合包版本一致')
    const project={gameId:entry.gameID,classId:entry.categoryClassID,allowModDistribution:false}
    const info=fileInfo(ref,{...entry.installedFile,gameId:entry.gameID,modId:entry.addonID},project)
    const localName=entry.fileNameOnDisk||entry.installedFile.fileName
    if(typeof localName!=='string'||/[\\/<>"|?*]/.test(localName))throw Error('CurseForge 本地文件名无效')
    const local=await safeTarget(directory,info.path.split('/')[0]+'/'+localName)
    return {...info,local}
  }
}

export async function resolveCurseFiles(refs,task,key,directory){
  const result=[],paths=new Set()
  const lookup=directory?await installedFiles(directory):null
  let bytes=0
  for(let start=0;start<refs.length;start+=40){
    const batch=refs.slice(start,start+40)
    task.progress(10+start/refs.length*15,'核对 CurseForge 文件 '+(start+1)+'–'+(start+batch.length)+' / '+refs.length)
    const files=lookup?[]:await query('/mods/files',{fileIds:batch.map(r=>r.fileID)},task.signal,key)
    const projects=lookup?[]:await query('/mods',{modIds:[...new Set(batch.map(r=>r.projectID))]},task.signal,key)
    for(const ref of batch){
      const info=lookup?await lookup(ref):fileInfo(ref,files.find(f=>f?.id===ref.fileID),projects.find(p=>p?.id===ref.projectID),key)
      const relative=info.path.toLowerCase()
      if(paths.has(relative))throw Error('CurseForge 文件路径重复：'+info.path)
      paths.add(relative)
      bytes+=info.fileSize
      if(bytes>16*1024**3)throw Error('CurseForge 清单总下载大小超过 16 GiB')
      result.push(info)
    }
  }
  return result
}

async function matches(file,info){
  const stat=await fs.lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})
  return stat?.isFile() && stat.size===info.fileSize && await hashFile(file)===info.hashes.sha1
}

export async function installCurseFiles(store,stage,refs,task,{key='',localFiles=[],directory}={}){
  const files=await resolveCurseFiles(refs,task,key,directory)
  const supplied=new Map(),missing=[]
  let done=0
  for(const file of localFiles){
    task.signal.throwIfAborted()
    const stat=await fs.lstat(file).catch(()=>null)
    if(stat?.isFile() && files.some(f=>f.fileSize===stat.size))supplied.set(await hashFile(file),file)
  }
  const concurrency=Math.max(1,Math.min(4,store.data.settings?.concurrency||4))
  await mapLimit(files,concurrency,async info=>{
    task.signal.throwIfAborted()
    const target=await safeTarget(stage,info.path)
    const cache=await safeTarget(store.root,'cache/curseforge/'+info.fileID+'-'+info.hashes.sha1)
    try{
      if(await matches(target,info))return
      if(await fs.lstat(target).catch(()=>null))throw Error('清单与覆盖目录中的同名文件内容不同')
      if(!await matches(cache,info)){
        const local=supplied.get(info.hashes.sha1)||info.local
        if(local){
          if(!await matches(local,info))throw Error('本地文件缺失或哈希校验失败，请检查所选实例中的同名文件')
          await fs.mkdir(path.dirname(cache),{recursive:true})
          await fs.copyFile(local,cache)
        }else if(info.url){
          const checks={size:info.fileSize,...info.hashes}
          if(key)checks.request=(url,opts)=>officialDownload(url,opts,key)
          try{await task.download(info.url,cache,checks)}
          catch(e){
            task.signal.throwIfAborted()
            if(!/HTTP (?:401|403|404|451)\b/.test(e.message))throw e
            missing.push({...info,reason:e.message})
            return
          }
        }else{
          missing.push({...info,reason:'未提供自动下载地址'})
          return
        }
      }
      task.signal.throwIfAborted()
      await fs.mkdir(path.dirname(target),{recursive:true})
      await fs.copyFile(cache,target)
      if(!await matches(target,info))throw Error('文件大小或哈希校验失败')
    }catch(e){
      task.signal.throwIfAborted()
      throw Error('CurseForge '+info.path+'（'+label(info)+'）：'+e.message)
    }finally{
      task.progress(25+70*(++done)/files.length,'检查 CurseForge 文件 '+done+' / '+files.length+' · '+info.path)
    }
  })
  if(missing.length){
    const error=Error('CurseForge 还需手动补齐 '+missing.length+' 个文件。请下载指定版本，再点“选择文件并重试”。'+(localFiles.length?' 所选文件中仍有内容与清单不符或缺失。':''))
    error.manualFiles=missing.map(({path,page,projectID,fileID,reason})=>({path,page,projectID,fileID,reason}))
    throw error
  }
  return files.map(({url,page,local,...record})=>record)
}
