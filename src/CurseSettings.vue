<script setup>
import {onMounted,ref} from 'vue'
const api=window.launcher,key=ref(''),hasKey=ref(false),message=ref('')
async function configure(value){
  try{
    hasKey.value=await api.curseSessionKey(value)
    key.value=''
    message.value=value===undefined?'':hasKey.value?'本次运行使用官方接口。':'本次运行的密钥已清除。'
  }catch(e){message.value=e.message}
}
onMounted(()=>{if(api?.curseSessionKey)configure()})
</script>
<template>
<section>
  <h3>CurseForge 清单导入</h3>
  <small>可选填自己的 CurseForge 开发者密钥，直接使用官方接口。只在本次运行中使用，退出即清除。本地实例补齐无需密钥。</small>
  <label>API Key <input type="password" v-model.trim="key" maxlength="512" autocomplete="new-password" :placeholder="hasKey?'本次已配置':'可留空'"></label>
  <button :disabled="!key" @click="configure(key)">本次使用官方接口</button>
  <button v-if="hasKey" @click="configure('')">清除密钥</button>
  <small role="status">{{message}}</small>
</section>
</template>
