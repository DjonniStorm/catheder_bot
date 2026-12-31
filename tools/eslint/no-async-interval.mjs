export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      overlappingPoll: "Wait for the current poll to finish before scheduling the next one.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const [callback] = node.arguments;
        const inlineAsyncCallback =
          callback?.async &&
          (callback.type === "ArrowFunctionExpression" || callback.type === "FunctionExpression");
        if (!inlineAsyncCallback) {
          return;
        }

        const { callee } = node;
        const isInterval =
          (callee.type === "Identifier" && callee.name === "setInterval") ||
          (callee.type === "MemberExpression" &&
            (callee.computed
              ? callee.property.type === "Literal" && callee.property.value === "setInterval"
              : callee.property.type === "Identifier" && callee.property.name === "setInterval"));

        if (isInterval) {
          context.report({ node: callback, messageId: "overlappingPoll" });
        }
      },
    };
  },
};
