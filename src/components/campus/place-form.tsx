import { Platform, ScrollView, View } from 'react-native';

import { AppText } from '@/components/text';
import { Chip, GhostButton, PrimaryButton, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { LiveFix, LocationAccess } from '@/hooks/use-live-location';
import type { CampusCategory } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { CAMPUS_CATEGORIES, COMMON_PLACES, MAX_NAME, MAX_NOTE } from '@/utils/campus';
import { formatCoordinates, parseCoordinates, type GeoPoint } from '@/utils/geo';
import { moduleAccent } from '@/theme/tokens';

/** Where a new place goes: where the phone is, a spot picked on the map, typed coordinates, or where it already is. */
export type Where = 'here' | 'picked' | 'typed' | 'saved';

export type PlaceDraft = { id?: string; name: string; category: CampusCategory; note: string; where: Where; point?: GeoPoint; typed: string };

export function pointOf(draft: PlaceDraft, here: GeoPoint | null): GeoPoint | null {
  if (draft.where === 'here') return here;
  if (draft.where === 'typed') return parseCoordinates(draft.typed);
  return draft.point ?? null;
}

/** A pin for the shared campus map from where the phone is needs the GPS within this (metres). */
export const SHARED_PIN_ACCURACY = 30;

/**
 * The form for adding or editing a campus place: one of the student's own, or (`shared`) a pin on
 * the campus map students build together, placed where they stand or on the map, never typed in.
 */
export function PlaceForm({
  draft,
  fix,
  access,
  onChange,
  onAllow,
  onPick,
  onSave,
  shared,
  busy,
  error,
}: {
  draft: PlaceDraft;
  fix: LiveFix | null;
  access: LocationAccess;
  onChange: (draft: PlaceDraft) => void;
  onAllow: () => void;
  onPick?: () => void;
  onSave: () => void;
  /** For the shared campus map: the school's short name. */
  shared?: { school: string };
  busy?: boolean;
  error?: string | null;
}) {
  const styles = useStyles();
  const colors = useColors();
  const set = (patch: Partial<PlaceDraft>) => onChange({ ...draft, ...patch });
  const point = pointOf(draft, fix);
  // A shared pin from where the student stands needs a good GPS fix.
  const roughHere = !!shared && draft.where === 'here' && !!fix && (fix.accuracy === undefined || fix.accuracy > SHARED_PIN_ACCURACY);
  const ready = draft.name.trim().length >= 2 && !!point && !roughHere;

  let whereText: string;
  if (draft.where === 'here') {
    whereText = roughHere
      ? `The GPS is rough here (within ${fix?.accuracy ? Math.round(fix.accuracy) : '?'} m). Step into the open and wait a moment, or pick the spot on the map.`
      : fix
      ? `Where you are now: ${formatCoordinates(fix)}${fix.accuracy ? ` (within ${Math.round(fix.accuracy)} m)` : ''}. Stand at the entrance for the best pin.`
      : access === 'granted'
        ? 'Finding where you are…'
        : access === 'unavailable'
          ? 'Location isn’t available here. Pick the spot or type its coordinates.'
          : 'Allow location to pin where you are standing.';
  } else if (draft.where === 'typed') {
    whereText = point ? `That's ${formatCoordinates(point)}.` : 'Type the latitude, then the longitude, like 6.5158, 3.3896 (from any maps app).';
  } else {
    whereText = point ? `${draft.where === 'saved' ? 'Where it is now' : 'The spot you picked'}: ${formatCoordinates(point)}.` : 'Pick the spot on the map.';
  }

  return (
    <>
      <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        {!draft.id ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {COMMON_PLACES.map((place) => (
              <Chip accent={moduleAccent.map} key={place.name} label={place.name} selected={draft.name === place.name} onPress={() => set({ name: place.name, category: place.category })} />
            ))}
          </ScrollView>
        ) : null}
        <TextField
          placeholder="Name, like Faculty of Science or LT 1"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={MAX_NAME}
          accessibilityLabel="Place name"
        />
        <AppText variant="caption">Kind of place</AppText>
        <View style={styles.wrap}>
          {CAMPUS_CATEGORIES.map((c) => (
            <Chip accent={moduleAccent.map} key={c.value} label={c.one} icon={c.icon} selected={draft.category === c.value} onPress={() => set({ category: c.value })} />
          ))}
        </View>
        <AppText variant="caption">Where is it?</AppText>
        <View style={styles.wrap}>
          {draft.id ? <Chip accent={moduleAccent.map} label="Leave it where it is" selected={draft.where === 'saved'} onPress={() => set({ where: 'saved' })} /> : null}
          {access !== 'unavailable' ? <Chip accent={moduleAccent.map} label="Where I am now" icon="myLocation" selected={draft.where === 'here'} onPress={() => set({ where: 'here' })} /> : null}
          {draft.where === 'picked' ? <Chip accent={moduleAccent.map} label="The spot I picked" icon="pin" selected onPress={() => {}} /> : null}
          {shared ? null : <Chip accent={moduleAccent.map} label="Type coordinates" selected={draft.where === 'typed'} onPress={() => set({ where: 'typed' })} />}
        </View>
        <AppText variant="small" color={point ? colors.text : colors.textMuted}>
          {whereText}
        </AppText>
        {draft.where === 'here' && !fix && (access === 'undetermined' || (access === 'blocked' && Platform.OS !== 'web')) ? (
          <GhostButton label={access === 'blocked' ? 'Open settings' : 'Allow location'} icon="myLocation" onPress={onAllow} />
        ) : null}
        {draft.where === 'typed' ? (
          <TextField
            placeholder="6.5158, 3.3896"
            value={draft.typed}
            onChangeText={(typed) => set({ typed })}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            accessibilityLabel="Coordinates: latitude, longitude"
          />
        ) : null}
        {onPick ? <GhostButton label={draft.where === 'picked' ? 'Pick again on the map' : 'Pick the spot on the map'} icon="map" onPress={onPick} /> : null}
        <TextField
          placeholder="Note: floor, landmark, opening hours (optional)"
          value={draft.note}
          onChangeText={(note) => set({ note })}
          maxLength={MAX_NOTE}
          multiline
          inputStyle={styles.noteInput}
          accessibilityLabel="Note"
        />
        {shared ? (
          <AppText variant="small" color={colors.textMuted}>
            Everyone at {shared.school} sees it on the campus map and can walk to it. Classmates confirm it to verify it.
          </AppText>
        ) : null}
        {error ? (
          <AppText variant="small" color={colors.danger}>
            {error}
          </AppText>
        ) : null}
      </ScrollView>
      <PrimaryButton
        label={draft.id ? 'Save changes' : shared ? 'Add to the campus map' : 'Save place'}
        icon="check"
        disabled={!ready}
        loading={busy}
        onPress={onSave}
        style={styles.save}
      />
    </>
  );
}

const useStyles = createStyles(() => ({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  form: { flexGrow: 0 },
  formContent: { gap: Spacing.md, paddingBottom: Spacing.sm },
  noteInput: { minHeight: 64, textAlignVertical: 'top' },
  save: { marginTop: Spacing.sm },
}));
