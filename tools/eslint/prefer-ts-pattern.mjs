const getComparison = (node) => {
  if (
    node.type !== "BinaryExpression" ||
    node.operator !== "===" ||
    node.left.type === "Literal" ||
    node.right.type !== "Literal"
  ) {
    return null;
  }
  return node.left;
};

const getDiscriminants = (node) => {
  if (node.type === "LogicalExpression") {
    return [...getDiscriminants(node.left), ...getDiscriminants(node.right)];
  }
  const discriminant = getComparison(node);
  return discriminant === null ? [] : [discriminant];
};

const chain = (node) => {
  const result = [];
  let current = node;
  while (current !== null && current.type === "IfStatement") {
    const discriminants = getDiscriminants(current.test);
    if (discriminants.length === 0) {
      return null;
    }
    result.push(...discriminants);
    current = current.alternate;
  }
  return result;
};

export default {
  meta: {
    type: "suggestion",
    docs: {
      description: "Prefer ts-pattern for repeated comparisons of one discriminant.",
    },
    schema: [
      {
        type: "object",
        properties: { minimumBranches: { type: "integer", minimum: 2 } },
        additionalProperties: false,
      },
    ],
    messages: {
      preferPattern: "Use ts-pattern for repeated strict comparisons of the same discriminant.",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const minimumBranches = context.options[0]?.minimumBranches ?? 2;
    const reported = new Set();
    const hasSameDiscriminant = (nodes) => {
      if (nodes.some((node) => getDiscriminants(node).length === 0)) {
        return false;
      }
      const texts = nodes
        .flatMap((node) => getDiscriminants(node))
        .map((node) => sourceCode.getText(node));
      return texts.length > 0 && texts.every((text) => text === texts[0]);
    };
    const reportIfLong = (nodes) => {
      if (nodes.length < minimumBranches || !hasSameDiscriminant(nodes) || reported.has(nodes[0])) {
        return;
      }
      reported.add(nodes[0]);
      context.report({ node: nodes[0], messageId: "preferPattern" });
    };
    return {
      IfStatement(node) {
        if (node.parent.type === "IfStatement" && node.parent.alternate === node) {
          return;
        }
        reportIfLong(chain(node) ?? []);
      },
      BlockStatement(node) {
        let sequence = [];
        for (const statement of node.body) {
          if (statement.type === "IfStatement" && statement.alternate === null) {
            sequence.push(statement.test);
            continue;
          }
          reportIfLong(sequence);
          sequence = [];
        }
        reportIfLong(sequence);
      },
    };
  },
};
