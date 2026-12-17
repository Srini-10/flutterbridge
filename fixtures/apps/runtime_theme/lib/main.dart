import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    themeMode: ThemeMode.light,
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4), brightness: Brightness.light),
    darkTheme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4), brightness: Brightness.dark),
    home: const Scaffold(body: RuntimeThemeDemo()),
  ),
);

class RuntimeThemeDemo extends StatelessWidget {
  const RuntimeThemeDemo({super.key});

  @override
  Widget build(BuildContext context) {
    final bool isLight = Theme.of(context).brightness == Brightness.light;
    final bool useM3 = Theme.of(context).useMaterial3;
    final ColorScheme scheme = Theme.of(context).colorScheme;
    final TextTheme styled = Theme.of(context).textTheme.apply(
      bodyColor: scheme.onSurface,
      displayColor: scheme.primary,
    );
    return Column(
      children: <Widget>[
        Text('> light=$isLight m3=$useM3 font=${styled.bodyMedium?.fontSize}'),
      ],
    );
  }
}
