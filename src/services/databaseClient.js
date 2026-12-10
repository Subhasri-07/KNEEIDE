function requireApi() {
  if (!window.kneeRehabAPI) {
    throw new Error('Electron IPC bridge unavailable. Launch via Electron.');
  }
  return window.kneeRehabAPI;
}

export const databaseClient = {
  async getAppInfo() {
    if (!window.kneeRehabAPI) return null;
    return window.kneeRehabAPI.getAppInfo();
  },
  async setWindowSize(mode) {
    if (!window.kneeRehabAPI?.setWindowSize) return null;
    return window.kneeRehabAPI.setWindowSize(mode);
  },
  async quitApp() {
    if (!window.kneeRehabAPI?.quitApp) return;
    return window.kneeRehabAPI.quitApp();
  },
  async listPatients()           { return requireApi().patients.list(); },
  async getNextPatientCode()     { return requireApi().patients.nextCode(); },
  async savePatient(patient)     { return requireApi().patients.save(patient); },
  async deletePatient(id)        { return requireApi().patients.delete(id); },
  async savePatientConfig(patientDbId, config) {
    return requireApi().patients.saveConfig(patientDbId, config);
  },
  async setPatientShareRemote(patientId, enabled) {
    return requireApi().patients.setShareRemote(patientId, enabled);
  },
  async applyPendingPatientConfig(patientId) {
    return requireApi().patients.applyPendingConfig(patientId);
  },
  async dismissPendingPatientConfig(patientId) {
    return requireApi().patients.dismissPendingConfig(patientId);
  },
  async listSessions(limit)      { return requireApi().sessions.list(limit); },
  async getSession(sessionId)    { return requireApi().sessions.get(sessionId); },
  async saveSession(summary)     { return requireApi().sessions.save(summary); },
  async setSessionPainRating(sessionId, painRating) {
    return requireApi().sessions.setPainRating(sessionId, painRating);
  },
  async getSettings()            { return requireApi().settings.get(); },
  async saveSettings(obj)        { return requireApi().settings.save(obj); },
  async hasDoctorPin()           { return requireApi().settings.hasDoctorPin(); },
  async verifyDoctorPin(pin)     { return requireApi().settings.verifyDoctorPin(pin); },
  async setDoctorPin(pin)        { return requireApi().settings.setDoctorPin(pin); },
  async getRecoveryCode()        { return requireApi().settings.getRecoveryCode(); },
  async resetPinWithRecovery(c)  { return requireApi().settings.resetPinWithRecovery(c); },
  async getActiveProfile()       { return requireApi().settings.getActiveProfile(); },
  async setActiveProfile(id)     { return requireApi().settings.setActiveProfile(id); },
  async saveExportFile(payload) {
    if (!window.kneeRehabAPI?.export?.saveFile) return { saved: false, canceled: true };
    return window.kneeRehabAPI.export.saveFile(payload);
  },
  async exportBackup() {
    return requireApi().backup.exportDb();
  },
  async restoreBackup() {
    return requireApi().backup.restoreDb();
  },
  async showNotification(payload) {
    if (!window.kneeRehabAPI?.system?.notify) return { shown: false };
    return window.kneeRehabAPI.system.notify(payload);
  },
  async getHardwareStatus() {
    if (!window.kneeRehabAPI) return null;
    return window.kneeRehabAPI.hardware.getStatus();
  },
  async listHardwarePorts() {
    if (!window.kneeRehabAPI) return [];
    return window.kneeRehabAPI.hardware.listPorts();
  },
  async connectHardware(cfg) {
    if (!window.kneeRehabAPI?.hardware?.connect) return null;
    return window.kneeRehabAPI.hardware.connect(cfg);
  },
  async disconnectHardware() {
    if (!window.kneeRehabAPI?.hardware?.disconnect) return null;
    return window.kneeRehabAPI.hardware.disconnect();
  },
  async configureHardware(cfg) {
    if (!window.kneeRehabAPI?.hardware?.configure) return null;
    return window.kneeRehabAPI.hardware.configure(cfg);
  },
  async ingestHardwarePacket(payload, { transport = 'ble', deviceName = '' } = {}) {
    if (!window.kneeRehabAPI?.hardware?.ingestPacket) return null;
    return window.kneeRehabAPI.hardware.ingestPacket({ payload, transport, deviceName });
  },
  async setBleHardwareState(stateObj) {
    if (!window.kneeRehabAPI?.hardware?.setBleState) return null;
    return window.kneeRehabAPI.hardware.setBleState(stateObj);
  },
  async cancelBleHardwareScan() {
    if (!window.kneeRehabAPI?.hardware?.cancelBleScan) return null;
    return window.kneeRehabAPI.hardware.cancelBleScan();
  },
  subscribeHardwarePackets(cb) {
    if (!window.kneeRehabAPI?.hardware?.onPacket) return () => {};
    return window.kneeRehabAPI.hardware.onPacket(cb);
  },

  // Wi-Fi Caregiver & Doctor Web Portal client methods
  async getPortalStatus() {
    if (!window.kneeRehabAPI?.portal) return { running: false, urls: [], tokens: [], logs: [] };
    return window.kneeRehabAPI.portal.getStatus();
  },
  async startPortal() {
    return requireApi().portal.start();
  },
  async stopPortal() {
    return requireApi().portal.stop();
  },
  async createPortalPairCode(payload) {
    return requireApi().portal.createPairCode(payload);
  },
  async clearPortalPairCode() {
    if (!window.kneeRehabAPI?.portal) return null;
    return window.kneeRehabAPI.portal.clearPairCode();
  },
  async revokePortalToken(tokenId) {
    return requireApi().portal.revokeToken(tokenId);
  },
  async revokeAllPortalTokens() {
    return requireApi().portal.revokeAll();
  },
  async openLocalPortalBrowser(pairCode = '') {
    if (!window.kneeRehabAPI?.portal?.openLocalBrowser) return null;
    return window.kneeRehabAPI.portal.openLocalBrowser(pairCode);
  },
  async getWifiStatus() {
    if (!window.kneeRehabAPI?.wifi) return null;
    return window.kneeRehabAPI.wifi.getStatus();
  },
  async scanWifiNetworks() {
    if (!window.kneeRehabAPI?.wifi) return [];
    return window.kneeRehabAPI.wifi.scan();
  },
  async saveEsp32WifiConfig(payload) {
    return requireApi().wifi.saveEsp32Config(payload);
  },
  pushPortalTelemetry(frame) {
    if (window.kneeRehabAPI?.portal?.pushTelemetry) {
      window.kneeRehabAPI.portal.pushTelemetry(frame);
    }
  },
  subscribePortalStatus(cb) {
    if (!window.kneeRehabAPI?.portal?.onStatusChanged) return () => {};
    return window.kneeRehabAPI.portal.onStatusChanged(cb);
  },
  subscribePortalPlanQueued(cb) {
    if (!window.kneeRehabAPI?.portal?.onPlanQueued) return () => {};
    return window.kneeRehabAPI.portal.onPlanQueued(cb);
  },
};
