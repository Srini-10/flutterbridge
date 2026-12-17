import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: PopupMenuAnchorDemo()),
  ),
);

class PopupMenuAnchorDemo extends StatefulWidget {
  const PopupMenuAnchorDemo({super.key});

  @override
  State<PopupMenuAnchorDemo> createState() => _PopupMenuAnchorDemoState();
}

class _PopupMenuAnchorDemoState extends State<PopupMenuAnchorDemo> {
  String _selectedMenu = 'none';
  String _anchorChoice = 'none';

  @override
  Widget build(BuildContext context) {
    return Column(
      children: <Widget>[
        Text('> popup=$_selectedMenu anchor=$_anchorChoice'),
        PopupMenuButton<String>(
          tooltip: 'Actions',
          onSelected: (String value) {
            setState(() {
              _selectedMenu = value;
            });
          },
          itemBuilder: (BuildContext context) => const <PopupMenuEntry<String>>[
            PopupMenuItem<String>(value: 'one', child: Text('One')),
            PopupMenuDivider(),
            PopupMenuItem<String>(value: 'two', child: Text('Two')),
          ],
          child: const Text('Popup'),
        ),
        MenuAnchor(
          builder: (BuildContext context, MenuController controller, Widget? child) {
            return ElevatedButton(
              onPressed: () {
                if (controller.isOpen) {
                  controller.close();
                } else {
                  controller.open();
                }
              },
              child: Text(controller.isOpen ? 'Close menu' : 'Open menu'),
            );
          },
          menuChildren: <Widget>[
            MenuItemButton(
              onPressed: () {
                setState(() {
                  _anchorChoice = 'a1';
                });
              },
              child: const Text('Anchor 1'),
            ),
            SubmenuButton(
              menuChildren: <Widget>[
                MenuItemButton(
                  onPressed: () {
                    setState(() {
                      _anchorChoice = 's1';
                    });
                  },
                  child: const Text('Sub 1'),
                ),
              ],
              child: const Text('More'),
            ),
          ],
        ),
      ],
    );
  }
}
