import path from 'node:path'
import {promises as fs} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {getJSON} from './downloads.mjs'
import {inside,hashFile,requireHTTPS} from './util.mjs'

export const modrinth='https://api.modrinth.com/v2'
export const contentFolders={mod:'mods',resourcepack:'resourcepacks',shader:'shaderpacks'}
export function compatible(version,instance,type){
  return version.game_versions.includes(instance.version) &&
    (type!=='mod' && type!=='modpack' || version.loaders.includes(instance.loader))
}
export function browseLoader(instance,type){
  return ['mod','modpack'].includes(type) && instance.loader !== 'vanilla'
}
export function packCompatible(version,instance){
  return version.game_versions.includes(instance.version) && (instance.loader === 'vanilla'
    ? version.loaders.some(loader=>['fabric','forge','neoforge'].includes(loader))
    : version.loaders.includes(instance.loader))
}
export async function versions(project,instance,type){
  const params=new URLSearchParams({game_versions:JSON.stringify([instance.version])})
  if(browseLoader(instance,type))params.set('loaders',JSON.stringify([instance.loader]))
  const result=await getJSON(modrinth+'/project/'+encodeURIComponent(project)+'/version?'+params)
  return type==='modpack'?result.filter(v=>packCompatible(v,instance)):result
}
export async function searchContent(instance,{query='',type='mod',offset=0,version=instance.version,loader=instance.loader,category=''}){
  if(!['mod','resourcepack','shader','modpack'].includes(type))throw Error('内容类型无效')
  instance=browseContext(instance,{version,loader})
  if(category && !/^[a-z0-9-]{1,60}$/.test(category))throw Error('分类无效')
  const facets=[['project_type:'+type],['versions:'+instance.version]]
  if(category)facets.push(['categories:'+category])
  if(browseLoader(instance,type))facets.push(['categories:'+instance.loader])
  return getJSON(modrinth+'/search?'+new URLSearchParams({query:String(query).slice(0,120),facets:JSON.stringify(facets),limit:'20',offset:String(Math.max(0,Number(offset)||0))}))
}
export function browseContext(instance,filter={}){
  const version=filter.version || instance.version,loader=filter.loader || instance.loader
  if(!/^[\w.+-]{1,80}$/.test(version)||!['vanilla','fabric','forge','neoforge','quilt'].includes(loader))throw Error('筛选条件无效')
  return {...instance,version,loader}
}
export function installed(store,instance){
  return store.data.settings.isolated || instance.isolated ? (instance.installed ||= []) : (store.data.sharedInstalled ||= [])
}
export function setInstalled(store,instance,value){
  if(store.data.settings.isolated || instance.isolated)instance.installed=value
  else store.data.sharedInstalled=value
}
export async function safeTarget(root,relative){
  const file=inside(root,relative)
  let cursor=root
  for(const part of relative.split('/')){
    cursor=path.join(cursor,part)
    const info=await fs.lstat(cursor).catch(e=>{if(e.code!=='ENOENT')throw e})
    if(info?.isSymbolicLink())throw Error('目录包含链接，请使用普通实例目录')
  }
  return file
}
export function downloadURL(url){
  const parsed=requireHTTPS(url)
  if(!['cdn.modrinth.com','github.com','raw.githubusercontent.com','gitlab.com','mediafilez.forgecdn.net','edge.forgecdn.net'].includes(parsed.hostname))throw Error('整合包包含不支持的下载域名：'+parsed.hostname)
  return parsed.href
}
export function matchesDependency(dep,row){
  return !row.disabled && (dep.version_id ? row.versionId===dep.version_id : !!dep.project_id && row.projectId===dep.project_id)
}
export async function resolveContent(instance,versionId,existing=[],{
  dependencyMode='resolve',selected=[],retained=[],repair=[],warnings=[]
}={}){
  const result=new Map(),incompatible=[],loose=[]
  const known=new Map(selected.map(v=>[v.id,v]))
  const label=r=>r.title+' '+(r.localVersion||r.versionNumber||r.versionId)
  const link=(parent,row)=>{if(parent && !parent.dependencies.includes(row.projectId))parent.dependencies.push(row.projectId)}
  async function visit(id,parent){
    const local=retained.find(r=>r.versionId===id)
    if(local){link(parent,local);return}
    const version=known.get(id)||await getJSON(modrinth+'/version/'+encodeURIComponent(id))
    known.set(id,version)
    const projectId=version.project_id
    const conflict=result.get(projectId)||retained.find(r=>r.projectId===projectId)
    if(conflict){
      if(conflict.versionId!==version.id){
        const detail=(parent?label(parent)+' 要求 ':'所选版本为 ')+conflict.title+' '+(version.version_number||id)+'，'+(result.has(projectId)?'清单中已有 ':'本地已有 ')+label(conflict)
        if(result.has(projectId))throw Error('依赖要求冲突：'+detail+'。请调整所选版本。')
        if(dependencyMode!=='prefer-installed')throw Error('[DEPENDENCY_VERSION] '+detail+'。请核对前置版本。')
        warnings.push(detail+'。将保留本地版本，可能影响运行。')
      }
      link(parent,conflict)
      return
    }
    const project=await getJSON(modrinth+'/project/'+projectId)
    const type=project.project_type
    if(!contentFolders[type] || !compatible(version,instance,type))throw Error(project.title+' 没有匹配当前游戏版本和加载器的文件')
    const old=existing.find(e=>e.projectId===projectId)
    if(old && old.versionId!==version.id)throw Error(project.title+' 已安装其他版本，请先在已安装列表移除')
    const file=version.files.find(f=>f.primary) || version.files[0]
    if(!file?.hashes?.sha512)throw Error('内容缺少完整性校验')
    const relative=contentFolders[type]+'/'+file.filename
    inside('/validation',relative)
    const record={projectId,versionId:version.id,title:project.title,versionNumber:version.version_number,icon_url:project.icon_url,type,path:relative,hashes:file.hashes,size:file.size,url:downloadURL(file.url),dependencies:[]}
    result.set(projectId,record)
    link(parent,record)
    for(const dep of version.dependencies || []){
      if(dep.dependency_type==='incompatible')incompatible.push([record,dep])
      if(dep.dependency_type==='required' && dependencyMode!=='selected-only')await requireDependency(record,dep)
    }
  }
  async function requireDependency(parent,dep){
    if(dep.version_id)return visit(dep.version_id,parent)
    if(!dep.project_id)throw Error('[DEPENDENCY_UNRESOLVED] 请手动安装外部依赖：'+(dep.file_name||parent.title))
    loose.push([parent,dep.project_id])
  }
  // Resolve explicit versions before choosing a default for a project-only requirement.
  for(const id of Array.isArray(versionId)?versionId:[versionId])await visit(id)
  for(const [parent,dep] of repair)await requireDependency({...parent,dependencies:[]},dep)
  for(const [parent,projectId] of loose){
    const chosen=result.get(projectId)||retained.find(r=>r.projectId===projectId)
    if(chosen){link(parent,chosen);continue}
    const p=await getJSON(modrinth+'/project/'+projectId)
    const choices=await versions(projectId,instance,p.project_type)
    if(!choices[0]?.id)throw Error('[DEPENDENCY_UNRESOLVED] '+label(parent)+' 需要前置「'+(p.title||projectId)+'」，但 Modrinth 未返回适用于 Minecraft '+instance.version+' / '+instance.loader+' 的版本。请调整该模组版本或检查前置项目支持的版本。')
    await visit(choices[0].id,parent)
  }
  const all=[...existing,...retained,...result.values()]
  for(const [parent,dep] of incompatible){
    const hit=all.find(r=>matchesDependency(dep,r))
    if(hit)throw Error(label(parent)+' 与 '+label(hit)+' 明确声明不兼容，请调整选择。')
  }
  return [...result.values()]
}
export async function installContent(store,instance,versionId,task){
  const before=installed(store,instance)
  const records=await resolveContent(instance,versionId,before)
  const root=store.directory(instance.id)
  const staging=path.join(store.root,'staging',randomUUID())
  await fs.mkdir(staging,{recursive:true})
  const added=[]
  try{
    for(let i=0;i<records.length;i++){
      const r=records[i]
      const dest=await safeTarget(root,r.path)
      const present=await fs.stat(dest).catch(()=>null)
      if(present && await hashFile(dest,'sha512')!==r.hashes.sha512)throw Error('目标文件已存在且内容不同：'+r.path)
      task.progress(i/records.length*90,'下载 '+r.title+'（含必需依赖）')
      if(!present)await task.download(r.url,inside(staging,r.path),{...r.hashes,size:r.size})
    }
    for(const r of records){
      const staged=inside(staging,r.path)
      if(!await fs.stat(staged).catch(()=>null))continue
      const dest=await safeTarget(root,r.path)
      await fs.mkdir(path.dirname(dest),{recursive:true})
      await fs.copyFile(staged,dest,fs.constants.COPYFILE_EXCL)
      added.push(dest)
    }
    setInstalled(store,instance,[...before.filter(e=>!records.some(r=>r.projectId===e.projectId)),...records])
    store.save()
  }catch(e){
    setInstalled(store,instance,before)
    for(const file of added)await fs.unlink(file)
    throw e
  }finally{await fs.rm(staging,{recursive:true,force:true})}
  task.progress(100,'内容和必需依赖已安装')
}
