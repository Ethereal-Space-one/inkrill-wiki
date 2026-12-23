import { useConfigStore } from '@/stores/config'

// An invitation is useful only where the local acceptance page can open.
// In particular, an external sign-in URL redirects away from that page.
export function useInvitationsEnabled() {
  return useConfigStore(
    (s) =>
      s.smtpEnabled &&
      !s.loginUrl &&
      !s.httpRemoteUserEnabled &&
      !s.authDisabled,
  )
}
