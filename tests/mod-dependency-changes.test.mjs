import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rename,rm,readFile} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {Store} from '../electron/store.mjs'
import {scanMods,fingerprint,checkMods,planMods} from '../electron/mod-manager.mjs'

const required=(project_id,version_id)=>({dependency_type:'required',project_id,version_id})
const blocks=(project_id,version_id)=>({dependency_type:'incompatible',project_id,version_id})
const hash=id=>createHash('sha512').update(id).digest('hex')
function mod(id,project_id,...dependencies){
  return {id,project_id,dependencies,version_number:id,game_versions:['1.21.1'],loaders:['neoforge'],version_type:'release',
    files:[{filename:project_id+'.jar',hashes:{sha512:hash(id)},size:id.length,url:'https://cdn.modrinth.com/'+id}]}
}
async function fixture(t,installed){
  const root=await mkdtemp(path.join(os.tmpdir(),'chenmeng-deps-'))
  const original=global.fetch
  t.after(async()=>{global.fetch=original;await rm(root,{recursive:true,force:true})})
  const store=new Store(root),instance=store.instance(store.data.selectedId)
  instance.loader='neoforge'
  const dir=path.join(store.directory(instance.id),'mods')
  const records=[
    mod('s14','Sodium'),mod('s15','Sodium'),mod('s16','Sodium'),
    mod('iris','Iris',required('Sodium','s14'),blocks('Embeddium'),blocks('X','x1')),
    mod('map','Map'),mod('extra','Extra',required('Sodium')),
    mod('other','Other',required('Sodium','s15')),mod('em','Embeddium'),
    mod('x1','X'),mod('x2','X'),mod('bad','Bad',blocks('Sodium','s15')),
    mod('pin','Pin',required('Sodium','s14'),required('Api','api')),mod('api','Api')
  ]
  const calls=[]
  global.fetch=async(url,opts)=>{
    const [kind,id]=new URL(url).pathname.split('/').slice(-2)
    calls.push(kind+'/'+id)
    if(id==='version_files'){
      const {hashes}=JSON.parse(opts.body)
      return Response.json(Object.fromEntries(records.filter(r=>hashes.includes(hash(r.id))).map(r=>[hash(r.id),r])))
    }
    if(kind==='version')return Response.json(records.find(v=>v.id===id))
    if(kind==='project')return Response.json({title:id,project_type:'mod'})
    if(id==='version')return Response.json(records.filter(v=>v.project_id===kind).reverse())
    throw Error('Unexpected request '+url)
  }
  for(const id of installed)await writeFile(path.join(dir,records.find(r=>r.id===id).project_id+'.jar'),id)
  const plan=async(versions,remove=[],dependencyMode='resolve',extra={})=>planMods(store,instance,{
    snapshot:fingerprint(await scanMods(store,instance)),versions,remove,dependencyMode,...extra
  })
  return {dir,calls,plan,check:async()=>checkMods(await scanMods(store,instance),instance)}
}

test('an existing Iris/Sodium version discrepancy does not block unrelated edits or get reinstalled',async t=>{
  const {plan,calls,dir,check}=await fixture(t,['iris','s15'])
  const result=await plan(['map','extra'])
  assert.deepEqual(result.changes.map(m=>m.projectId),['Map','Extra'])
  assert.deepEqual(result.changes[1].dependencies,['Sodium'])
  assert.deepEqual(result.remove,[])
  assert(!calls.some(c=>/iris|s14|s15|Sodium/.test(c)),calls.join(','))
  assert.equal(await readFile(path.join(dir,'Sodium.jar'),'utf8'),'s15')
  const iris=(await check()).find(r=>r.projectId==='Iris')
  assert.deepEqual(iris.missing,[])
  assert.match(iris.checkMessage,/保留/)
  assert.deepEqual((await plan([])).changes,[])
  await assert.rejects(plan([],['mods/Sodium.jar']),/Iris.*需要.*Sodium/)
  assert.deepEqual((await plan([],['mods/Iris.jar'])).remove,['mods/Iris.jar'])
})
test('retained incompatibility declarations apply to new files in both directions and targeted versions only',async t=>{
  const {plan}=await fixture(t,['iris','s15'])
  for(const mode of ['resolve','selected-only','prefer-installed']){
    for(const id of ['bad','em','x1'])await assert.rejects(plan([id],[],mode),/不兼容/)
  }
  assert.equal((await plan(['x2'])).changes.length,1)
})
test('an exact mismatch needs consent and preserving the local file still resolves other dependencies',async t=>{
  const {plan}=await fixture(t,['s15'])
  await assert.rejects(plan(['pin']),/DEPENDENCY_VERSION.*Pin.*Sodium.jar s14.*Sodium.jar s15/)
  const result=await plan(['pin'],[],'prefer-installed')
  assert.deepEqual(result.changes.map(m=>m.projectId),['Pin','Api'])
  assert.deepEqual(result.changes[0].dependencies,['Sodium','Api'])
  assert.deepEqual(result.remove,[])
  assert.match(result.warnings.join(''),/保留本地版本/)
})
test('a missing dependency is repaired explicitly, while existing exact pins and disabled files are protected',async t=>{
  const {plan,dir}=await fixture(t,['iris'])
  assert.deepEqual((await plan(['map'])).changes.map(m=>m.versionId),['map'])
  assert.deepEqual((await plan([])).changes.map(m=>m.versionId),['s14'])
  assert.deepEqual((await plan(['map'],[],'resolve',{repairMissing:true})).changes.map(m=>m.versionId),['map','s14'])
  await writeFile(path.join(dir,'Sodium.jar'),'s14')
  await assert.rejects(plan(['s15']),/Iris.*Sodium.*s14/)
  await rename(path.join(dir,'Sodium.jar'),path.join(dir,'Sodium.jar.disabled'))
  await assert.rejects(plan(['extra']),/已禁用/)
})
test('exact requirements and manual picks win over project defaults regardless of order',async t=>{
  const {plan}=await fixture(t,[])
  for(const versions of [['extra','other'],['other','extra'],['extra','s15'],['s15','extra']]){
    const result=await plan(versions)
    assert.deepEqual(result.changes.filter(r=>r.projectId==='Sodium').map(r=>r.versionId),['s15'])
  }
  await assert.rejects(plan(['iris','other'],[],'prefer-installed'),/依赖要求冲突/)
})
