# Stay on Capacitor; native Android code only where measured need arises

Status: accepted.

The app stays a web frontend in a Capacitor WebView. A React Native rewrite would replace the table's animation pipeline (View Transitions), drag and drop, layout and menus, and drop the shared web build. The gain, native chrome and an accessibility tree without WebView quirks, does not justify that for a turn-based card game.

When a measured problem needs native help, such as safe-area insets, system bars, haptics or the Back button, add it in this order:

1. An existing Capacitor plugin.
2. A small custom plugin in `frontend/android/`.

Native calls live behind one platform module in the frontend. It does nothing in a browser and calls the plugin on Android. Components and game code never import Capacitor directly, so the frontend stays game-agnostic and the web build stays free of Android code.

Each native addition needs a web fallback and a Maestro flow on the APK. Nothing native is added speculatively; the first candidate is an optional full-screen setting, and measurements of worker startup on phones decide whether anything more is needed.
