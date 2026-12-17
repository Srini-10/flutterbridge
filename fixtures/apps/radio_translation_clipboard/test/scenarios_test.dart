import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:radio_translation_clipboard/main.dart';

final Map<String, Widget Function()> widgets = <String, Widget Function()>{
  'RadioTranslationDemo': () => const RadioTranslationDemo(),
};

List<String> outputs(WidgetTester tester) => <String>[
      for (final Text t in tester.widgetList<Text>(find.byType(Text)))
        if ((t.data ?? '').startsWith('> ')) t.data!,
    ];

void main() {
  final Map<String, dynamic> scripts = jsonDecode(
    File('test/scenarios.json').readAsStringSync(),
  ) as Map<String, dynamic>;
  final Map<String, List<List<String>>> recorded =
      <String, List<List<String>>>{};

  for (final MapEntry<String, dynamic> entry in scripts.entries) {
    testWidgets('scenario ${entry.key}', (WidgetTester tester) async {
      tester.view.physicalSize = const Size(800, 4000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(child: widgets[entry.key]!()),
          ),
        ),
      );
      final List<List<String>> trace = <List<String>>[outputs(tester)];
      for (final Object? label in entry.value as List<dynamic>) {
        await tester.tap(find.text(label! as String));
        await tester.pump();
        trace.add(outputs(tester));
      }
      recorded[entry.key] = trace;
    });
  }

  testWidgets('RadioGroup + RadioListTile selection and disabled tile in real Flutter', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: RadioTranslationDemo())),
    );
    expect(outputs(tester).single, '> selected=option1 copied=false');
    await tester.tap(find.text('Option 2'));
    await tester.pump();
    expect(outputs(tester).single, '> selected=option2 copied=false');
    await tester.tap(find.text('Option 3'));
    await tester.pump();
    expect(outputs(tester).single, '> selected=option2 copied=false');
  });

  tearDownAll(() {
    final String rendered =
        '${const JsonEncoder.withIndent('  ').convert(recorded)}\n';
    final File file = File('test/expected.json');
    if (Platform.environment['WRITE_EXPECTED'] == '1') {
      file.writeAsStringSync(rendered);
    } else if (file.readAsStringSync() != rendered) {
      throw StateError(
        'test/expected.json is stale: rerun with WRITE_EXPECTED=1 and review the diff.',
      );
    }
  });
}
