/**
 * The School Vault account part of Settings: who is signed in, with Sign out, which then opens
 * the sign-in screen so the student can sign in again or with another account. Signed out, a way
 * to sign in. It is the one Supabase account behind packages, codes, admin tools and Campus Social.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ErrorNote, UserAvatar } from '@/components/social';
import { AppText } from '@/components/text';
import { Card, IconBadge, ListRow } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useSignOut } from '@/hooks/use-sign-out';
import { useSocial } from '@/store/social-store';
import { createStyles } from '@/theme';
import { moduleAccent } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { STORE_BUILD } from '@/utils/storeBuild';

const openAccount = () => router.push('/social/account');

export function SchoolVaultAccount() {
  const social = useSocial();
  const styles = useStyles();
  const { signOut, busy } = useSignOut();
  const [error, setError] = useState<string | null>(null);

  // This build isn't connected to the School Vault server: the account screen says so.
  if (!social.configured) {
    return (
      <ListRow
        icon="person"
        accent={moduleAccent.feed}
        title="Campus account"
        subtitle="Sign in or sign up, your campus profile, sign out"
        onPress={openAccount}
      />
    );
  }

  if (!social.ready) {
    return (
      <Card>
        <AppText variant="small">Checking your account…</AppText>
      </Card>
    );
  }

  if (!social.userId) {
    return (
      <Card style={styles.card}>
        <View style={styles.row}>
          <IconBadge name="person" size={44} />
          <View style={styles.text}>
            <AppText variant="bodyStrong">You’re not signed in</AppText>
            <AppText variant="small">
              {STORE_BUILD
                ? 'Sign in to use your packages on this phone, and to post and chat on Campus Social.'
                : 'Sign in to use your packages and codes on this phone, and to post and chat on Campus Social.'}
            </AppText>
          </View>
        </View>
        <Button label="Sign in or create account" icon="login" onPress={openAccount} />
      </Card>
    );
  }

  const profile = social.profile;
  const name = profile?.display_name.trim() || social.email || 'Your account';

  const out = async () => {
    setError(null);
    const result = await signOut();
    // Straight to the sign-in screen: sign in again, or with another account. Back returns here.
    if (result === 'signed_out') openAccount();
    else if (result !== 'cancelled') setError(result.error);
  };

  return (
    <>
      <Card style={styles.card}>
        <View style={styles.row}>
          <UserAvatar url={profile?.avatar_url} name={name} size={48} />
          <View style={styles.text}>
            <AppText variant="bodyStrong">{name}</AppText>
            {profile ? <AppText variant="small">@{profile.username}</AppText> : null}
            {profile && social.email ? <AppText variant="small">{social.email}</AppText> : null}
            {!profile ? <AppText variant="small">Signed in. No campus profile yet.</AppText> : null}
          </View>
        </View>
        <AppText variant="small">
          {STORE_BUILD
            ? 'One account for your packages and your Campus Social profile, posts and chats, on any phone you sign in on.'
            : 'One account for your packages and codes, and your Campus Social profile, posts and chats, on any phone you sign in on.'}
        </AppText>
        {error ? <ErrorNote message={error} /> : null}
        <Button label="Sign out" icon="logout" variant="secondary" loading={busy} onPress={out} />
      </Card>
      <ListRow
        icon="person"
        accent={moduleAccent.feed}
        title="Campus account"
        subtitle="Your campus profile, notifications and blocked accounts"
        onPress={openAccount}
      />
    </>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  text: { flex: 1, gap: Spacing.xs },
}));
