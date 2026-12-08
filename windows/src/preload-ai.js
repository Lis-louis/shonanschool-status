'use strict';
// 「AI に聞く」の窓と、画面の範囲を選ぶ窓に渡すもの（決まった操作の呼び出しと状態の受け取りだけ）。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('assist', {
  act: (name, ...args) => ipcRenderer.invoke('assist', name, ...args),
  onState: fn => ipcRenderer.on('assist-state', (_e, s) => fn(s)),
});
