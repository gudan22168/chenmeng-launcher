import {sourceText} from './sources.mjs'
import path from 'node:path'
import {promises as fs} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {getJSON,USER_AGENT} from './downloads.mjs'
import {inside,javaMajor,hashFile,readJSON} from './util.mjs'
import {isDeepStrictEqual} from 'node:util'
import {checkJava,detectJava} from './vanilla.mjs'

export async function loaderVersions(game,loader){
  if(loader==='vanilla')return []
  if(loader==='fabric'){
    const items=await getJSON('https://meta.fabricmc.net/v2/versions/loader/'+encodeURIComponent(game))
    return items.map(v=>v.loader.version)
  }
  if(!['forge','neoforge'].includes(loader))throw Error('不支持的加载器')
  const base=loader==='forge'?'https://maven.minecraftforge.net/net/minecraftforge/forge/':'https://maven.neoforged.net/releases/net/neoforged/neoforge/'
  let versions
  if(loader==='neoforge'){
    versions=await sourceText('https://maven.neoforged.net/api/maven/details/releases/net/neoforged/neoforge',undefined,text=>{const data=JSON.parse(text);if(!Array.isArray(data.files))throw Error('NeoForge 版本目录无效');return data.files.filter(f=>f.type==='DIRECTORY').map(f=>f.name)})
  }else{
    const xml=await sourceText(base+'maven-metadata.xml',undefined,text=>{if(!text.includes('<version>'))throw Error('版本列表无效');return text})
    versions=[...xml.matchAll(/<version>([^<]+)<\/version>/g)].map(m=>m[1])
  }
  if(loader==='forge')versions=versions.filter(v=>v.startsWith(game+'-')).map(v=>v.slice(game.length+1))
  else{
    const parts=game.split('.')
    const prefix=game.startsWith('1.') ? parts[1]+'.'+(parts[2]||'0')+'.' : parts[0]+'.'+parts[1]+'.'+(parts[2]||'0')+'.'
    versions=versions.filter(v=>v.startsWith(prefix))
  }
  return versions.sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}))
}
// Forge's patched client and the split Minecraft resources are not in the
// launch classpath. Check these outputs too before skipping the processors.
export async function loaderReceipt(root,instance,versionId){
  const {version,loader,loaderVersion,metadataHash}=instance
  if(!metadataHash || !versionId || !loaderVersion)return null
  if(instance.layout==='standard' && versionId!==instance.directoryName)return null
  const profileFile=inside(root,'versions/'+versionId+'/'+versionId+'.json')
  const profile=await readJSON(profileFile)
  if(profile.id!==versionId || profile.inheritsFrom!==version || !profile.mainClass)return null
  const files=[profileFile]
  if(loader==='fabric'){
    if(!profile.libraries.some(l=>l.name==='net.fabricmc:fabric-loader:'+loaderVersion))return null
  }else{
    const forge=loader==='forge'
    const args=profile.arguments?.game||[]
    const arg=key=>args.includes(key)?args[args.indexOf(key)+1]:null
    const mappings=arg(forge?'--fml.mcpVersion':'--fml.neoFormVersion')
    if(!mappings || arg('--fml.mcVersion')!==version || arg(forge?'--fml.forgeVersion':'--fml.neoForgeVersion')!==loaderVersion)return null
    const artifact=forge?version+'-'+loaderVersion:loaderVersion
    const prefix='libraries/'+(forge?'net/minecraftforge/forge/':'net/neoforged/neoforge/')+artifact+'/'+loader+'-'+artifact
    const client=version+'-'+mappings
    files.push(inside(root,prefix+'-client.jar'),inside(root,prefix+'-universal.jar'),inside(root,'libraries/net/minecraft/client/'+client+'/client-'+client+'-extra.jar'))
  }
  const hashes=await Promise.all(files.map(async file=>{
    if(!(await fs.stat(file)).size)throw Error('加载器文件为空')
    return hashFile(file,'sha256')
  }))
  return {versionId,version,loader,loaderVersion,metadataHash,hashes}
}

export async function prepareLoader(store,instance,base,task,account,natives){
  const [{MinecraftFolder,Version,generateArguments},{createModernForgeInstallWorkflow,createFabricInstallWorkflow,createNodeInstallRuntime,executeInstallWorkflow,resolveLibraryInstallFiles}]=await Promise.all([import('@xmcl/core'),import('@xmcl/installer')])
  const root=store.minecraftRoot(instance.id),mc=MinecraftFolder.from(root)
  const baseDir=inside(root,'versions/'+instance.version)
  if(instance.layout!=='standard'){
    for(const [from,ext,sha] of [['version.json','.json',instance.metadataHash],['client.jar','.jar',base.downloads.client.sha1]]){
      const dest=path.join(baseDir,instance.version+ext)
      if(!task.quick || !sha || await hashFile(dest).catch(()=>null)!==sha)await fs.copyFile(path.join(baseDir,from),dest)
    }
  }
  const major=javaMajor(base)
  const java=task.verifiedJava || (await checkJava(instance.javaPath || 'java',major) ? (instance.javaPath || 'java') : await detectJava(major))
  if(!java && instance.loader!=='fabric')throw Error('安装 '+instance.loader+' 需要 Java '+major+'，请在设置中选择兼容 Java 后重试')
  if(java)instance.javaPath=java
  if(!instance.loaderVersion){
    instance.loaderVersion=(await loaderVersions(instance.version,instance.loader))[0]
    if(!instance.loaderVersion)throw Error('该游戏版本没有可用加载器')
    store.save()
  }
  async function download(files,stage=90){
    for(let n=0;n<files.length;n++){
      task.signal?.throwIfAborted()
      const f=files[n],checksum=f.checksum
      if(checksum?.algorithm==='sha1' && task.verified?.get(f.path)===checksum.value)continue
      if(checksum && await hashFile(f.path,checksum.algorithm).catch(()=>null)===checksum.value)continue
      if(!checksum && await fs.stat(f.path).catch(()=>null))continue
      let last
      for(const url of f.urls){
        try{
          await task.download(url,f.path,{json:f.validator==='json',size:f.size>0?f.size:undefined,...(checksum?{[checksum.algorithm]:checksum.value}:{})})
          last=null;break
        }catch(e){last=e}
      }
      if(last || !f.urls.length)throw last || Error('缺少加载器依赖 '+f.path)
      task.progress(stage,'加载器依赖 '+(n+1)+' / '+files.length)
    }
  }
  async function install(){
    const runtime=createNodeInstallRuntime({
      signal:task.signal,download,
      runJava:async command=>{
        task.progress(95,'处理 '+instance.loader+' 安装文件，请稍候')
        await promisify(execFile)(command.executable,command.args,{cwd:command.cwd,env:{...process.env,...command.env},windowsHide:true,timeout:600000,maxBuffer:16*1024*1024,signal:task.signal})
      }
    })
    let workflow
    if(instance.loader==='fabric'){
      workflow=createFabricInstallWorkflow({minecraft:mc,minecraftVersion:instance.version,version:instance.loaderVersion,side:'client'})
    }else{
      const forge=instance.loader==='forge'
      const artifact=forge?instance.version+'-'+instance.loaderVersion:instance.loaderVersion
      const relative=(forge?'net/minecraftforge/forge/':'net/neoforged/neoforge/')+artifact+'/'+(forge?'forge':'neoforge')+'-'+artifact+'-installer.jar'
      const url=(forge?'https://maven.minecraftforge.net/':'https://maven.neoforged.net/releases/')+relative
      const sha=await sourceText(url+'.sha1',task.signal,text=>{const value=text.trim().split(/\s/)[0];if(!/^[a-f0-9]{40}$/i.test(value))throw Error('安装器校验值无效');return value})
      workflow=createModernForgeInstallWorkflow({
        id:instance.loader+'-'+artifact,minecraft:mc,minecraftVersion:instance.version,artifactVersion:artifact,
        installer:{path:inside(root,'libraries/'+relative),urls:[url],checksum:{algorithm:'sha1',value:sha}},
        java,installOptions:{java,side:'client'},side:'client'
      })
    }
    const result=await executeInstallWorkflow(workflow,runtime,{signal:task.signal,onEvent:event=>{
      if(event.type==='task-start')task.progress(90,'安装 '+instance.loader+' · '+event.task.type)
    }})
    let versionId=typeof result==='string'?result:result.version
    if(instance.layout==='standard'){
      const profile=JSON.parse(await fs.readFile(inside(root,'versions/'+versionId+'/'+versionId+'.json'),'utf8'))
      versionId=instance.directoryName
      await fs.writeFile(path.join(store.profileDirectory(instance.id),versionId+'.json'),JSON.stringify({...profile,id:versionId},null,2))
    }
    return versionId
  }
  let versionId=instance.versionId,resolved,receipt
  if(task.quick && instance.status==='installed' && instance.loaderReceipt){
    task.progress(82,'检查已安装的 '+instance.loader+' '+instance.loaderVersion)
    receipt=await loaderReceipt(root,instance,versionId).catch(()=>null)
    if(receipt && isDeepStrictEqual(receipt,instance.loaderReceipt)){
      resolved=await Version.parse(root,versionId).catch(()=>null)
    }
  }
  task.signal?.throwIfAborted()
  if(!resolved){
    task.progress(84,'准备安装或修复 '+instance.loader+' '+instance.loaderVersion)
    versionId=await install()
    resolved=await Version.parse(root,versionId)
    receipt=await loaderReceipt(root,instance,versionId).catch(()=>null)
  }
  task.progress(96,'校验 '+instance.loader+' 运行库')
  await download(resolveLibraryInstallFiles(resolved.libraries,mc),96)
  task.progress(99,'准备游戏启动参数')
  const args=await generateArguments({
    version:resolved,gamePath:store.directory(instance.id),resourcePath:root,javaPath:java || 'java',
    gameProfile:{name:account.name,id:account.uuid},accessToken:account.accessToken || '0',
    userType:account.type==='microsoft'?'msa':'legacy',maxMemory:instance.memory,
    nativeRoot:natives,extraJVMArgs:[],launcherName:'chenmeng'
  })
  for(let n=0;n<args.length;n++){
    if(args[n]==='--clientId')args[n+1]=account.clientId || '0'
    if(args[n]==='--xuid')args[n+1]=account.xuid || '0'
  }
  instance.versionId=versionId
  instance.loaderReceipt=receipt
  instance.status='installed'
  store.save()
  // generateArguments includes the Java executable; launch() supplies it to spawn separately.
  return {major,verifiedJava:java,cwd:store.directory(instance.id),args:args.slice(1)}
}
