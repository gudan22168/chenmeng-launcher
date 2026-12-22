import {assertText,inside} from './util.mjs'

export function parseManifest(data,wrapper=''){
  if(data?.manifestType!=='minecraftModpack'||data.manifestVersion!==1)throw Error('CurseForge 清单无效，仅支持 minecraftModpack 格式的 manifestVersion 1')
  const version=data.minecraft?.version,loaders=data.minecraft?.modLoaders??[]
  if(typeof version!=='string'||!/^\d[\w.+-]{0,79}$/.test(version))throw Error('CurseForge 清单缺少有效的 Minecraft 版本')
  if(!Array.isArray(loaders))throw Error('CurseForge 加载器列表无效')
  let loader='vanilla',loaderVersion=''
  if(loaders.length){
    const primary=loaders.length===1?loaders:loaders.filter(l=>l?.primary===true)
    if(primary.length!==1)throw Error('CurseForge 清单中有多个加载器，无法确定主加载器')
    const id=primary[0]?.id
    const match=typeof id==='string' && id.match(/^(forge|neoforge|fabric(?:-loader)?)-(\d[\w.+-]{0,79})$/i)
    if(!match)throw Error('不支持此 CurseForge 加载器或版本：'+String(id).slice(0,96)+'。请使用 Forge、NeoForge 或 Fabric 整合包')
    loader=match[1].toLowerCase().split('-')[0]
    loaderVersion=match[2]
    if(loader==='forge'&&loaderVersion.startsWith(version+'-'))loaderVersion=loaderVersion.slice(version.length+1)
    if(!/^\d/.test(loaderVersion))throw Error('CurseForge 加载器版本无效')
  }
  const overrides=data.overrides??'overrides'
  if(typeof overrides!=='string')throw Error('CurseForge 覆盖目录无效')
  const folder=overrides.replace(/\/$/,'')
  inside('/validation',folder)
  if(!Array.isArray(data.files)||data.files.length>5000)throw Error('CurseForge 清单缺少文件列表或文件数超过 5000')
  const seen=new Set()
  const files=data.files.map((f,n)=>{
    if(![f?.projectID,f?.fileID].every(id=>Number.isSafeInteger(id)&&id>0) ||
      (f.required!==undefined && typeof f.required!=='boolean'))throw Error('CurseForge 清单第 '+(n+1)+' 项的项目 ID、文件 ID 或必选标记无效')
    if(seen.has(f.fileID))throw Error('CurseForge 清单包含重复文件 ID '+f.fileID)
    seen.add(f.fileID)
    return {projectID:f.projectID,fileID:f.fileID,required:f.required!==false}
  })
  return {type:'curseforge',name:assertText(data.name||'CurseForge '+version),version,loader,loaderVersion,prefix:wrapper+folder+'/',files}
}
