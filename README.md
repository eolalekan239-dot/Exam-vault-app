# Exam Vault

Study app built with [Expo](https://expo.dev) (SDK 58) and Expo Router.

## Get started

```bash
npm install
npx expo start
```

Then open the app in Expo Go, an Android emulator, an iOS simulator, or the web (press `w`).

Screens live in `src/app/` (each file is a route); shared components, hooks and theme live in `src/components`, `src/hooks` and `src/constants`.

## Link to your Expo account

```bash
npm install -g eas-cli
eas login
eas init   # creates the project on expo.dev and adds extra.eas.projectId to app.json
```

After that, EAS Build, Update and Workflows can find the project.
