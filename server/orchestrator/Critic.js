export class Critic {
  annotate({ vision, ideas }) {
    const lowerVision = vision.toLowerCase();
    return ideas.map((idea) => {
      const text = `${idea.title} ${idea.description}`.toLowerCase();
      if (lowerVision.includes("приват") && (text.includes("analytics") || text.includes("tracking"))) {
        return {
          ...idea,
          critic: {
            rating: "CAUTION",
            note: "Идея может конфликтовать с privacy-first vision и требует отдельного согласования."
          }
        };
      }

      if (idea.effort === "HIGH" && idea.impact === "LOW") {
        return {
          ...idea,
          critic: {
            rating: "REWORK",
            note: "Соотношение effort/impact слабое, стоит сузить объём перед запуском."
          }
        };
      }

      return {
        ...idea,
        critic: {
          rating: "GOOD",
          note: "Идея согласуется с текущим vision и может быть рассмотрена менеджером."
        }
      };
    });
  }
}
