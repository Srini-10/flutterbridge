import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// A family whose one member is replaced at the application root: `itemByIdProvider('a')` is overridden
/// with a value, `itemByIdProvider('b')` keeps the family's own create.
final itemByIdProvider = Provider.family<String, String>((ref, id) => 'item-$id');

/// A `StateProvider` family whose one member's initial state is replaced via `.overrideWith(create)` —
/// the only member-override form Dart's API gives a `StateProvider` (no `overrideWithValue`).
final filterByIdProvider = StateProvider.family<String, String>((ref, seed) => seed);

void main() {
  runApp(
    ProviderScope(
      overrides: [
        itemByIdProvider('a').overrideWithValue('overridden-a'),
        filterByIdProvider('all').overrideWith((ref) => 'seeded-all'),
      ],
      child: const App(),
    ),
  );
}

class App extends StatelessWidget {
  const App({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(home: const HomeScreen());
}

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final overridden = ref.watch(itemByIdProvider('a'));
    final sibling = ref.watch(itemByIdProvider('b'));
    final filter = ref.watch(filterByIdProvider('all'));
    final otherFilter = ref.watch(filterByIdProvider('none'));
    return Text('$overridden $sibling $filter $otherFilter');
  }
}
