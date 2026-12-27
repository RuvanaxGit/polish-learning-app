import { isNamedTimeZone } from '#shared/contracts/settings';

// PRD US-02: the time zone defaults to the browser's at first sign-in. The
// server stores null until the browser reports it; this runs once per load and
// only while the stored value is still unset, so it never overrides a choice.
export default defineNuxtPlugin(() => {
  const { me } = useCurrentUser();
  const { updateSettings } = useSettingsApi();
  let reported = false;

  watch(me, (current) => {
    if (reported || !current || current.settings.timezone !== null) {
      return;
    }
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // An offset or an unknown name is not reported: the value stays unset and
    // the default applies, as Settings shows (D-60).
    if (!timezone || !isNamedTimeZone(timezone)) {
      return;
    }
    reported = true;
    void updateSettings({ timezone });
  }, { immediate: true });
});
