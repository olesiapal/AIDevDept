import { Lightbulb } from "lucide-react";

function ideasForSprint(sprint) {
  if (!sprint) return [];
  if (sprint.critic_output?.annotated_ideas?.length) {
    return sprint.critic_output.annotated_ideas;
  }
  return sprint.ideologist_output?.ideas || [];
}

function groupByArea(ideas) {
  return ideas.reduce((acc, idea) => {
    acc[idea.area] = acc[idea.area] || [];
    acc[idea.area].push(idea);
    return acc;
  }, {});
}

export default function IdeaList({ sprint }) {
  const ideas = ideasForSprint(sprint);
  const groups = groupByArea(ideas);

  return (
    <section className="ideas-section">
      <div className="section-title">
        <Lightbulb size={18} />
        <div>
          <span className="eyebrow">{sprint ? sprint.sprint_id : "Ideologist"}</span>
          <h2>Идеи</h2>
        </div>
      </div>

      {ideas.length === 0 ? (
        <div className="empty-state">Идей пока нет.</div>
      ) : (
        Object.entries(groups).map(([area, areaIdeas]) => (
          <div className="idea-group" key={area}>
            <h3>{area}</h3>
            <div className="idea-grid">
              {areaIdeas.map((idea) => (
                <article className="idea-card" key={idea.id}>
                  <div className="idea-card-header">
                    <strong>{idea.title}</strong>
                    <span>{idea.effort} / {idea.impact}</span>
                  </div>
                  <p>{idea.description}</p>
                  <footer>
                    <span>{idea.suggested_stack}</span>
                    {idea.critic ? <b>{idea.critic.rating}: {idea.critic.note}</b> : null}
                  </footer>
                </article>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
