import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: RadioTranslationDemo()),
  ),
);

enum RadioChoice { option1, option2, option3 }

class RadioTranslationDemo extends StatefulWidget {
  const RadioTranslationDemo({super.key});

  @override
  State<RadioTranslationDemo> createState() => _RadioTranslationDemoState();
}

class _RadioTranslationDemoState extends State<RadioTranslationDemo> {
  RadioChoice? _selected = RadioChoice.option1;
  bool _copied = false;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: <Widget>[
        Text('> selected=${_selected?.name ?? 'none'} copied=$_copied'),
        RadioGroup<RadioChoice>(
          groupValue: _selected,
          onChanged: (RadioChoice? next) {
            setState(() {
              _selected = next;
            });
          },
          child: Column(
            children: const <Widget>[
              RadioListTile<RadioChoice>(
                title: Text('Option 1'),
                value: RadioChoice.option1,
              ),
              RadioListTile<RadioChoice>(
                title: Text('Option 2'),
                value: RadioChoice.option2,
              ),
              RadioListTile<RadioChoice>(
                title: Text('Option 3'),
                value: RadioChoice.option3,
                enabled: false,
              ),
            ],
          ),
        ),
        const FractionalTranslation(
          translation: Offset(0.5, 0.0),
          child: Text('Translated'),
        ),
        DropdownMenu<RadioChoice>(
          inputDecorationTheme: const InputDecorationTheme(filled: true),
          dropdownMenuEntries: const <DropdownMenuEntry<RadioChoice>>[
            DropdownMenuEntry<RadioChoice>(value: RadioChoice.option1, label: 'One'),
          ],
        ),
        ElevatedButton(
          onPressed: () {
            Clipboard.setData(const ClipboardData(text: '#6750a4'));
            setState(() {
              _copied = true;
            });
          },
          child: const Text('Copy'),
        ),
      ],
    );
  }
}
