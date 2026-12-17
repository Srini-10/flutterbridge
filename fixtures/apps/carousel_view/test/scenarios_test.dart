import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:carousel_view/main.dart';

final Map<String, Widget Function()> widgets = <String, Widget Function()>{
  'CarouselViewDemo': () => const CarouselViewDemo(),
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
        await tester.pumpAndSettle();
        trace.add(outputs(tester));
      }
      recorded[entry.key] = trace;
    });
  }

  testWidgets('CarouselView onTap updates state in real Flutter', (
    WidgetTester tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: CarouselViewDemo())),
    );
    expect(outputs(tester).single, '> tapped=-1');
    await tester.tap(find.text('Item 1'));
    await tester.pump();
    expect(outputs(tester).single, '> tapped=1');
  });

  tearDownAll(() {
    if (Platform.environment['WRITE_EXPECTED'] == '1') {
      File('test/expected.json').writeAsStringSync(
        '${const JsonEncoder.withIndent('  ').convert(recorded)}\n',
      );
    } else {
      final Map<String, dynamic> expected = jsonDecode(
        File('test/expected.json').readAsStringSync(),
      ) as Map<String, dynamic>;
      expect(recorded, expected);
    }
  });
}
