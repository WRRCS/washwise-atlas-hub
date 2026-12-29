import { Component, type ReactNode } from 'react';

type Props = { name: string; children: () => ReactNode };
function SectionBody({ children }: Pick<Props, 'children'>) { return children(); }

/** Evaluate the section inside the boundary, not in the dashboard parent's render. */
export class DashboardSection extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <section role="status" className="bg-card rounded-xl ring-1 ring-black/5 p-4 sm:p-5">
      <h2 className="text-sm font-medium">{this.props.name}</h2>
      <p className="mt-2 text-sm text-destructive">This section could not load. Other dashboard sections are still available.</p>
      <button type="button" className="mt-2 text-sm font-medium text-brand" onClick={() => this.setState({ failed: false })}>Retry section</button>
    </section>;
    return <SectionBody>{this.props.children}</SectionBody>;
  }
}