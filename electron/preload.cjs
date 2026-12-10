const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kneeRehabAPI', {
  getAppInfo:    ()     => ipcRenderer.invoke('app:getInfo'),
  setWindowSize: (mode) => ipcRenderer.invoke('app:setWindowSize', mode),
  quitApp:       ()     => ipcRenderer.invoke('app:quit'),
  patients: {
    list:                 ()                     => ipcRenderer.invoke('patients:list'),
    nextCode:             ()                     => ipcRenderer.invoke('patients:nextCode'),
    save:                 (patient)              => ipcRenderer.invoke('patients:save', patient),
    saveConfig:           (patientDbId, config)  => ipcRenderer.invoke('patients:saveConfig', { patientDbId, config }),
    delete:               (patientId)            => ipcRenderer.invoke('patients:delete', patientId),
    setShareRemote:       (patientId, enabled)   => ipcRenderer.invoke('patients:setShareRemote', { patientId, enabled }),
    applyPendingConfig:   (patientId)            => ipcRenderer.invoke('patients:applyPendingConfig', patientId),
    dismissPendingConfig: (patientId)            => ipcRenderer.invoke('patients:dismissPendingConfig', patientId),
  },
  sessions: {
    list:          (limit)                => ipcRenderer.invoke('sessions:list', limit),
    get:           (sessionId)            => ipcRenderer.invoke('sessions:get', sessionId),
    save:          (summary)              => ipcRenderer.invoke('sessions:save', summary),
    setPainRating: (sessionId, painRating) => ipcRenderer.invoke('sessions:setPainRating', { sessionId, painRating }),
  },
  settings: {
    get:                  ()     => ipcRenderer.invoke('settings:get'),
    save:                 (obj)  => ipcRenderer.invoke('settings:save', obj),
    hasDoctorPin:         ()     => ipcRenderer.invoke('settings:hasDoctorPin'),
    verifyDoctorPin:      (pin)  => ipcRenderer.invoke('settings:verifyDoctorPin', pin),
    setDoctorPin:         (pin)  => ipcRenderer.invoke('settings:setDoctorPin', pin),
    getRecoveryCode:      ()     => ipcRenderer.invoke('settings:getRecoveryCode'),
    resetPinWithRecovery: (code) => ipcRenderer.invoke('settings:resetPinWithRecovery', code),
    getActiveProfile:     ()     => ipcRenderer.invoke('settings:getActiveProfile'),
    setActiveProfile:     (id)   => ipcRenderer.invoke('settings:setActiveProfile', id),
  },
  export: {
    saveFile: (payload) => ipcRenderer.invoke('export:saveFile', payload),
  },
  backup: {
    exportDb:  () => ipcRenderer.invoke('backup:export'),
    restoreDb: () => ipcRenderer.invoke('backup:restore'),
  },
  system: {
    notify: (payload) => ipcRenderer.invoke('system:notify', payload),
  },
  hardware: {
    getStatus:     ()    => ipcRenderer.invoke('hardware:getStatus'),
    listPorts:     ()    => ipcRenderer.invoke('hardware:listPorts'),
    connect:       (cfg) => ipcRenderer.invoke('hardware:connect', cfg),
    disconnect:    ()    => ipcRenderer.invoke('hardware:disconnect'),
    configure:     (cfg) => ipcRenderer.invoke('hardware:configure', cfg),
    ingestPacket:  (req) => ipcRenderer.invoke('hardware:ingestPacket', req),
    setBleState:   (st)  => ipcRenderer.invoke('hardware:setBleState', st),
    cancelBleScan: ()    => ipcRenderer.invoke('hardware:cancelBleScan'),
    onPacket: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, packet) => callback(packet);
      ipcRenderer.on('hardware:packet', handler);
      return () => ipcRenderer.removeListener('hardware:packet', handler);
    },
  },
  portal: {
    getStatus:        ()         => ipcRenderer.invoke('portal:getStatus'),
    start:            ()         => ipcRenderer.invoke('portal:start'),
    stop:             ()         => ipcRenderer.invoke('portal:stop'),
    createPairCode:   (payload)  => ipcRenderer.invoke('portal:createPairCode', payload),
    clearPairCode:    ()         => ipcRenderer.invoke('portal:clearPairCode'),
    revokeToken:      (tokenId)  => ipcRenderer.invoke('portal:revokeToken', tokenId),
    revokeAll:        ()         => ipcRenderer.invoke('portal:revokeAll'),
    openLocalBrowser: (pairCode) => ipcRenderer.invoke('portal:openLocalBrowser', pairCode),
    pushTelemetry:    (frame)    => ipcRenderer.send('portal:telemetry', frame),
    onStatusChanged: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, status) => callback(status);
      ipcRenderer.on('portal:statusChanged', handler);
      return () => ipcRenderer.removeListener('portal:statusChanged', handler);
    },
    onPlanQueued: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, patient) => callback(patient);
      ipcRenderer.on('portal:planQueued', handler);
      return () => ipcRenderer.removeListener('portal:planQueued', handler);
    },
  },
  wifi: {
    getStatus:       ()        => ipcRenderer.invoke('wifi:getStatus'),
    scan:            ()        => ipcRenderer.invoke('wifi:scan'),
    saveEsp32Config: (payload) => ipcRenderer.invoke('wifi:saveEsp32Config', payload),
  },
});
