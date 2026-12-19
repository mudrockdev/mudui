/**
 * TypeDoc plugin: documents Svelte components by their props.
 *
 * `svelte-package` emits components as `Component<$$ComponentProps>` (or, for
 * generic components, an `$$IsomorphicComponent` interface wrapping a `$$render`
 * function). Neither helper type is exported, so TypeDoc renders every component
 * as a bare `Component`. This replaces the type of each component variable with
 * its props object, so each prop is listed with its type and doc comment.
 *
 * TypeDoc runs on TypeScript 6, because TypeScript 7 has no compiler API for it
 * yet. `docs/use-typescript-6.ts` makes TypeDoc load `typescript-6`, so this file
 * imports the same copy to read the nodes and types TypeDoc hands it.
 */
import ts from "typescript-6";
import {
  Comment,
  CommentTag,
  Converter,
  ReflectionKind,
  type Application,
  type Context,
  type DeclarationReflection,
} from "typedoc";

interface FoundComponent {
  context: Context;
  reflection: DeclarationReflection;
  declaration: ts.VariableDeclaration;
}

export function load(app: Application) {
  const components: FoundComponent[] = [];

  app.converter.on(
    Converter.EVENT_CREATE_DECLARATION,
    (context, reflection) => {
      if (!reflection.kindOf(ReflectionKind.Variable)) return;
      let symbol = context.getSymbolFromReflection(reflection);
      if (!symbol) return;
      if (symbol.flags & ts.SymbolFlags.Alias)
        symbol = context.checker.getAliasedSymbol(symbol);
      const declaration = symbol.declarations?.find(ts.isVariableDeclaration);
      if (!declaration?.getSourceFile().fileName.endsWith(".svelte.d.ts"))
        return;
      components.push({ context, reflection, declaration });
    },
  );

  // The variable's type is set after EVENT_CREATE_DECLARATION, so swap it in later
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, () => {
    for (const { context, reflection, declaration } of components.splice(0)) {
      const props = propsTypeNode(context.checker, declaration);
      if (!props) {
        app.logger.warn(
          `Could not find the props of Svelte component ${reflection.getFriendlyFullName()}`,
        );
        continue;
      }
      reflection.type = context.converter.convertType(
        context.withScope(reflection),
        props,
      );
      reflection.comment ??= new Comment();
      if (reflection.comment.summary.length === 0) {
        reflection.comment.summary = [
          {
            kind: "text",
            text: `The \`${reflection.name}\` Svelte component. Its props:`,
          },
        ];
      }
      if (!reflection.comment.getTag("@group")) {
        reflection.comment.blockTags.push(
          new CommentTag("@group", [{ kind: "text", text: "Components" }]),
        );
      }
    }
  });
}

/** The type node that lists a component's props */
function propsTypeNode(
  checker: ts.TypeChecker,
  declaration: ts.VariableDeclaration,
): ts.TypeNode | undefined {
  const type = declaration.type;
  if (!type) return;

  // declare const Button: import("svelte").Component<$$ComponentProps, {}, "">;
  if (
    (ts.isImportTypeNode(type) || ts.isTypeReferenceNode(type)) &&
    type.typeArguments?.length
  ) {
    return unalias(checker, type.typeArguments[0]);
  }

  // Generic components: declare function $$render<T>(): { props: {...}; ... }
  for (const statement of declaration.getSourceFile().statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === "$$render" &&
      statement.type &&
      ts.isTypeLiteralNode(statement.type)
    ) {
      const member = statement.type.members.find(
        (m) => ts.isPropertySignature(m) && m.name.getText() === "props",
      );
      if (member && ts.isPropertySignature(member) && member.type)
        return unalias(checker, member.type);
    }
  }
}

/**
 * Follows references to local, unexported type aliases (`$$ComponentProps`)
 * so the props are rendered inline rather than as a dangling reference.
 */
function unalias(checker: ts.TypeChecker, node: ts.TypeNode): ts.TypeNode {
  if (!ts.isTypeReferenceNode(node)) return node;
  const symbol = checker.getSymbolAtLocation(node.typeName);
  const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
  if (!alias || alias.getSourceFile() !== node.getSourceFile()) return node;
  const exported = alias.modifiers?.some(
    (m) => m.kind === ts.SyntaxKind.ExportKeyword,
  );
  return exported ? node : unalias(checker, alias.type);
}
