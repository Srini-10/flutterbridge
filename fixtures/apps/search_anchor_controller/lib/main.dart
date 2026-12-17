import 'package:flutter/material.dart';

void main() => runApp(
  MaterialApp(
    theme: ThemeData(colorSchemeSeed: const Color(0xFF6750A4)),
    home: const Scaffold(body: SearchAnchorDemo()),
  ),
);

class SearchAnchorDemo extends StatefulWidget {
  const SearchAnchorDemo({super.key});

  @override
  State<SearchAnchorDemo> createState() => _SearchAnchorDemoState();
}

class _SearchAnchorDemoState extends State<SearchAnchorDemo> {
  String _selected = 'none';
  final SearchController _controller = SearchController();
  final List<String> _items = <String>['Red', 'Green', 'Blue'];

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: <Widget>[
        Text('> selected=$_selected'),
        SearchAnchor.bar(
          searchController: _controller,
          barHintText: 'Search colors',
          suggestionsBuilder: (BuildContext context, SearchController controller) {
            final String query = controller.value.text;
            return _items
                .where((String item) => item.contains(query))
                .map(
                  (String item) => ListTile(
                    title: Text(item),
                    onTap: () {
                      controller.selection = TextSelection.collapsed(
                        offset: controller.text.length,
                      );
                      controller.closeView(item);
                      setState(() {
                        _selected = item;
                      });
                    },
                  ),
                );
          },
        ),
      ],
    );
  }
}
