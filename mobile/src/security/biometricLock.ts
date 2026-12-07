export interface BiometricCapability {
  supported: boolean
  enrolled: boolean
}

interface NativeBiometricBridge {
  hasHardwareAsync(): Promise<boolean>
  isEnrolledAsync(): Promise<boolean>
  authenticateAsync(
    promptMessage: string,
    cancelLabel: string | null,
    disableDeviceFallback: boolean,
  ): Promise<{ success: boolean; error?: string }>
}

async function getBiometricModule(): Promise<NativeBiometricBridge | null> {
  try {
    const rn = await import('react-native')
    const mod = (rn?.NativeModules as { LifeFlowBiometric?: NativeBiometricBridge } | undefined)
      ?.LifeFlowBiometric
    return mod ?? null
  } catch {
    return null
  }
}

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const biometric = await getBiometricModule()
    if (!biometric) return { supported: false, enrolled: false }
    const hasHardware = await biometric.hasHardwareAsync()
    if (!hasHardware) return { supported: false, enrolled: false }
    const enrolled = await biometric.isEnrolledAsync()
    return { supported: true, enrolled }
  } catch {
    return { supported: false, enrolled: false }
  }
}

export async function authenticateWithBiometrics(
  promptMessage = 'Unlock LifeFlow',
): Promise<{ success: boolean; error?: string }> {
  try {
    const biometric = await getBiometricModule()
    if (!biometric) {
      return { success: false, error: 'Biometric hardware module unavailable' }
    }
    const cap = await getBiometricCapability()
    if (!cap.supported || !cap.enrolled) {
      return { success: false, error: 'Biometric authentication is not enrolled on this device' }
    }
    const result = await biometric.authenticateAsync(promptMessage, 'Cancel', false)
    return result.success
      ? { success: true }
      : { success: false, error: result.error ?? 'Authentication cancelled' }
  } catch {
    return { success: false, error: 'Biometric authentication unavailable' }
  }
}
