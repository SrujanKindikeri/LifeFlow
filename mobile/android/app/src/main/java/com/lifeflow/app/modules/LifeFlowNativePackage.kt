package com.lifeflow.app.modules

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LifeFlowNativePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return listOf(
      LifeFlowSqliteModule(reactContext),
      LifeFlowSecureStoreModule(reactContext),
      LifeFlowBiometricModule(reactContext),
      LifeFlowDeviceModule(reactContext),
      LifeFlowNotificationsModule(reactContext),
      LifeFlowFileModule(reactContext),
      LifeFlowFloatingLauncherModule(reactContext),
      LifeFlowAppUpdateModule(reactContext)
    )
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList()
  }
}
