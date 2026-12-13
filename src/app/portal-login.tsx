import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, PrimaryButton, IconBadge, SectionHeader, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { cleanHost, deleteLogin, getLogin, saveLogin, VAULT_AVAILABLE } from '@/services/vault';
import { useStore } from '@/store/app-store';
import { createStyles, useColors, useTokens } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { AUTOFILL_PASSWORD, AUTOFILL_USERNAME } from '@/utils/autofill';
import { openSchoolAction } from '@/utils/portalResolver';
import { space } from '@/theme/tokens';

/** True when the host is the school's own domain or one of its subdomains. */
function onDomain(host: string, domain: string) {
  return !!domain && (host === domain || host.endsWith(`.${domain}`));
}

/**
 * Saved Portal Login: the student's matric/registration number and portal password for one
 * school, kept in the phone's secure storage and typed into that school's sign-in pages by
 * the in-app browser.
 */
export default function PortalLoginScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const params = useLocalSearchParams<{ school?: string }>();
  const school = getInstitution(params.school || activeSchoolIdOf(data));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otherSite, setOtherSite] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saved, setSaved] = useState(false);
  // The form shows until a login is saved; then a summary takes its place. The fields leaving
  // the screen is also what tells the phone's password manager to offer to save the login.
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!school) return;
    let current = true;
    getLogin(school.id).then((login) => {
      if (!current || !login) return;
      setUsername(login.username);
      setPassword(login.password);
      setOtherSite(login.extraHost ?? '');
      setConfirmed(!!login.extraHost);
      setSaved(true);
      setEditing(false);
    });
    return () => {
      current = false;
    };
  }, [school]);

  if (!school) {
    return (
      <Screen header={<StackHeader title="Saved portal login" backIcon="close" ai={false} />}>
        <EmptyState
          icon="school"
          title="Choose your school first"
          body="Pick your school in School Hub, then come back to save your portal login."
          action="Open School Hub"
          onAction={() => router.navigate('/school-hub')}
        />
      </Screen>
    );
  }

  const domain = school.baseDomain.toLowerCase();
  const extraHost = cleanHost(otherSite);
  const typedOther = otherSite.trim().length > 0;
  const needsConfirm = !!extraHost && !onDomain(extraHost, domain);
  const canSave = VAULT_AVAILABLE && !!username.trim() && !!password && (!typedOther || !!extraHost) && (!needsConfirm || confirmed) && (!!domain || !!extraHost);

  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      await saveLogin(school.id, {
        username: username.trim(),
        password,
        extraHost: needsConfirm ? extraHost : undefined,
        savedAt: Date.now(),
      });
      dispatch({ type: 'savedLogin', schoolId: school.id, saved: true });
      setSaved(true);
      setEditing(false);
      haptic.success();
      setMessage(`Saved. SchoolVault fills it in on ${school.acronym}'s sign-in pages.`);
    } catch {
      setMessage("Your phone's secure storage didn't accept the login. Check that a screen lock is set, then try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await confirmAction(`Delete your saved ${school.acronym} login?`, 'It is removed from this phone. Your portal account is not affected.');
    if (!ok) return;
    await deleteLogin(school.id);
    dispatch({ type: 'savedLogin', schoolId: school.id, saved: false });
    setUsername('');
    setPassword('');
    setOtherSite('');
    setConfirmed(false);
    setSaved(false);
    setEditing(true);
    setMessage('Deleted from this phone.');
  };

  return (
    <Screen header={<StackHeader title="Saved portal login" subtitle={school.acronym} backIcon="close" ai={false} />}>
      <Reveal>
        <Card gradient>
          <View style={styles.privacyHead}>
            <IconBadge name="lock" size={40} />
            <AppText variant="heading" style={styles.flex}>
              Kept only on this phone
            </AppText>
          </View>
          <AppText variant="small">
            Your matric or registration number and portal password are stored in your phone&apos;s secure storage (the iOS
            Keychain or Android Keystore). They are never sent to SchoolVault or anyone else, never backed up, and the in-app
            browser types them only into pages on {domain || 'the sign-in website you confirm below'}.
          </AppText>
          <AppText variant="small">Anyone who can unlock your phone can use the app, so keep a screen lock on.</AppText>
        </Card>
      </Reveal>

      {!VAULT_AVAILABLE ? (
        <Reveal index={1}>
          <Card>
            <AppText variant="bodyStrong">Use the phone app to save a login</AppText>
            <AppText variant="small">Web browsers have no secure storage, so saved logins work only in the SchoolVault app on Android and iPhone.</AppText>
          </Card>
        </Reveal>
      ) : saved && !editing ? (
        <Reveal index={1} style={styles.group}>
          <SectionHeader title={`${school.acronym} portal login`} />
          <Card>
            <View style={styles.privacyHead}>
              <IconBadge name="checkCircle" size={40} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Login saved</AppText>
                <AppText variant="small" numberOfLines={1}>
                  {username} · password ••••••••
                </AppText>
              </View>
            </View>
            <GhostButton label="Change login" icon="edit" onPress={() => setEditing(true)} />
          </Card>
          {message ? (
            <AppText variant="small" color={colors.textSecondary} style={styles.center}>
              {message}
            </AppText>
          ) : null}
        </Reveal>
      ) : (
        <Reveal index={1} style={styles.group}>
          <SectionHeader title={`${school.acronym} portal login`} />
          <TextField
            icon="person"
            placeholder="Matric / Reg. no, email or username"
            value={username}
            onChangeText={setUsername}
            {...AUTOFILL_USERNAME}
            maxLength={80}
            accessibilityLabel="Matric number, registration number, email or username"
          />
          <TextField
            icon="key"
            placeholder="Portal password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            {...AUTOFILL_PASSWORD}
            maxLength={128}
            accessibilityLabel="Portal password"
          />

          <AppText variant="smallStrong" style={styles.label}>
            Sign-in page on another website (optional)
          </AppText>
          <TextField
            icon="globe"
            placeholder={domain ? `Only if it isn't on ${domain}` : 'e.g. portal.yourschool.com'}
            value={otherSite}
            onChangeText={(text) => {
              setOtherSite(text);
              setConfirmed(false);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            maxLength={120}
            accessibilityLabel="Sign-in website outside the school's domain"
          />
          {typedOther && !extraHost ? <AppText variant="small" color={colors.danger}>That doesn&apos;t look like a website address.</AppText> : null}
          {!domain && !extraHost ? (
            <AppText variant="small">SchoolVault doesn&apos;t know {school.acronym}&apos;s website yet. Type the portal&apos;s address above so auto-fill knows where your login belongs.</AppText>
          ) : null}
          {needsConfirm ? (
            <View style={styles.switchRow}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{extraHost} is my school&apos;s real portal</AppText>
                <AppText variant="small">Your login will be typed there too. Only confirm an address your school gave you.</AppText>
              </View>
              <Switch
                value={confirmed}
                onValueChange={setConfirmed}
                trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
                thumbColor={color.white}
                accessibilityLabel={`Confirm ${extraHost} is your school's portal`}
              />
            </View>
          ) : null}

          <PrimaryButton label={saved ? 'Update saved login' : 'Save login'} icon="lock" onPress={save} disabled={!canSave} loading={busy} />
          {message ? (
            <AppText variant="small" color={colors.textSecondary} style={styles.center}>
              {message}
            </AppText>
          ) : null}
        </Reveal>
      )}

      <Reveal index={2} style={styles.group}>
        <SectionHeader title="Auto-fill" />
        <Card>
          <View style={styles.switchRow}>
            <IconBadge name="autofill" size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Fill in sign-in pages</AppText>
              <AppText variant="small">On Login, Course registration and Results. The Auto-Fill button works on any step.</AppText>
            </View>
            <Switch
              value={data.autofill.enabled}
              onValueChange={(enabled) => {
                haptic.select();
                dispatch({ type: 'autofill', patch: { enabled } });
              }}
              trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
              thumbColor={color.white}
              accessibilityLabel="Fill in sign-in pages"
            />
          </View>
          <View style={styles.switchRow}>
            <IconBadge name="login" size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Press Sign in for me</AppText>
              <AppText variant="small">Only on a simple form with no captcha, once per visit, so a wrong password never repeats.</AppText>
            </View>
            <Switch
              value={data.autofill.autoSubmit}
              disabled={!data.autofill.enabled}
              onValueChange={(autoSubmit) => {
                haptic.select();
                dispatch({ type: 'autofill', patch: { autoSubmit } });
              }}
              trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
              thumbColor={color.white}
              accessibilityLabel="Press Sign in for me"
            />
          </View>
        </Card>
      </Reveal>

      {saved ? (
        <Reveal index={3} style={styles.group}>
          <GhostButton label={`Open ${school.acronym} portal`} icon="login" onPress={() => openSchoolAction(school, 'login')} />
          <GhostButton label="Delete saved login" icon="trash" tone="danger" onPress={remove} />
        </Reveal>
      ) : null}

      <View style={styles.footer}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          SchoolVault is not your school&apos;s portal. Change your password on the portal itself, then update it here.
        </AppText>
      </View>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  group: { gap: Spacing.md },
  label: { marginTop: Spacing.xs },
  center: { textAlign: 'center' },
  privacyHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xs },
  footer: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
