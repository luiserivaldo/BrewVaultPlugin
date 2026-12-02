import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Sent to an editor to make it redraw BrewVault's in-note decorations after a
 * setting they depend on changed ("Show block labels", the theme).
 */
export const blockDisplayChanged = StateEffect.define<null>();

export function isBlockDisplayChange(transactions: readonly { effects: readonly StateEffect<unknown>[] }[]): boolean {
	return transactions.some((transaction) => transaction.effects.some((effect) => effect.is(blockDisplayChanged)));
}

export function refreshBlockDisplay(view: EditorView): void {
	view.dispatch({ effects: blockDisplayChanged.of(null) });
}
