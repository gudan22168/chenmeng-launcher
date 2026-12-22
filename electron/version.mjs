import {createRequire} from 'node:module'

export const appVersion=createRequire(import.meta.url)('../package.json').version
export const userAgent='ChenMengLauncher/'+appVersion
