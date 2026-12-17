import 'package:flutter/material.dart';

void main() => runApp(const MaterialApp(home: Scaffold(body: MenuRefusalProbe())));

class MenuRefusalProbe extends StatelessWidget {
  const MenuRefusalProbe({super.key});

  @override
  Widget build(BuildContext context) {
    return DropdownMenu<String>(
      enableFilter: true,
      filterCallback: (List<DropdownMenuEntry<String>> entries, String filter) => entries,
      searchCallback: (List<DropdownMenuEntry<String>> entries, String query) => 0,
      dropdownMenuEntries: const <DropdownMenuEntry<String>>[
        DropdownMenuEntry<String>(value: 'a', label: 'A'),
      ],
    );
  }
}
