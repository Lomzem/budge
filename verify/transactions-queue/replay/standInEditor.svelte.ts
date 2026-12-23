import type { KeptDraft, Row } from './open-page';

export class StandInEditor {
	isOpen = $state(false);
	row: Row | undefined;
	kept: KeptDraft | undefined;

	open(row: Row | undefined) {
		this.row = row;
		this.kept = undefined;
		this.isOpen = true;
	}

	resume(kept: KeptDraft) {
		this.row = kept.row;
		this.kept = kept;
		this.isOpen = true;
	}

	close() {
		this.isOpen = false;
	}
}
