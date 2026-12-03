export interface BiometricCapability {
  supported: boolean
  enrolled: boolean
}

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const LocalAuth = await import('expo-local-authentication')
    const hasHardware = await LocalAuth.hasHardwareAsync()
    if (!hasHardware) return { supported: false, enrolled: false }
    const enrolled = await LocalAuth.isEnrolledAsync()
    return { supported: true, enrolled }
  } catch {
    return { supported: false, enrolled: false }
  }
}

export async function authenticateWithBiometrics(
  promptMessage = 'Unlock LifeFlow',
): Promise<{ success: boolean; error?: string }> {
  try {
    const LocalAuth = await import('expo-local-authentication')
    const cap = await getBiometricCapability()
    if (!cap.supported || !cap.enrolled) {
      return { success: true }
    }
    const result = await LocalAuth.authenticateAsync({
      promptMessage,
      fallbackLabel: 'Use device passcode',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    })
    return result.success
      ? { success: true }
      : { success: false, error: result.error ?? 'Authentication cancelled' }
  } catch {
    return { success: false, error: 'Biometric authentication unavailable' }
  }
}
