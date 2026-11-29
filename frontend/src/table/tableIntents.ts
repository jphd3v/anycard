import type {
  ClientIntent,
  GameView,
  MoveIntent,
} from "../../../shared/schemas";
import type { ServerConnection } from "../connection/serverConnection";
import type { ViewPresenter } from "../presenter/viewPresenter";
import type { StartGameKind } from "../presenter/startGameProgress";
import { t } from "../i18n";

/**
 * Table intents: every way a viewer acts on the table (dropping or clicking a
 * card onto a pile, reordering a hand, pressing an action, starting a deal,
 * restarting, host and viewer settings) goes through one module. Components
 * turn DOM and drag events into these calls; the module applies one policy to
 * all of them: nothing is sent for a seat the AI runs, card moves wait for the
 * seat's turn, intents are matched against the server's legal intents, and a
 * card move is shown optimistically while the server evaluates it.
 */

export type TableIntentPorts = {
  connection: Pick<ServerConnection, "send">;
  presenter: Pick<
    ViewPresenter,
    | "applyOptimisticMove"
    | "applyOptimisticReorder"
    | "markStartGamePending"
    | "startAfterRestart"
  >;
  /** A card move is out until the server accepts or rejects it. */
  setEvaluating(evaluating: boolean): void;
  /** Tells the viewer why nothing was sent. */
  refuse(message: string): void;
};

/** Who acts: the view as this viewer sees it and the seat they act for. */
export type TableActor = {
  view: GameView;
  seatId: string;
};

export type CardMove = {
  fromPileId: string;
  toPileId: string;
  cardId: number;
};

/**
 * A drag has already carried the card to its target, so it is shown there at
 * once. A click has not: the card stays put until the server answers, so the
 * move animates from where it was.
 */
export type MoveGesture = "drag" | "click";

export interface TableIntents {
  /** The legal move that takes `cardId` from one pile to another, if any. */
  legalMove(actor: TableActor, move: CardMove): MoveIntent | undefined;
  /** Whether `cardId` has any legal move out of `fromPileId`. */
  canMoveCard(actor: TableActor, fromPileId: string, cardId: number): boolean;
  moveCard(actor: TableActor, move: CardMove, gesture: MoveGesture): void;
  reorderCard(
    actor: TableActor,
    reorder: {
      pileId: string;
      cardId: number;
      fromIndex: number;
      toIndex: number;
    }
  ): void;
  /** Returns whether the action was sent. */
  pressAction(actor: TableActor, actionId: string): boolean;
  startDeal(actor: TableActor, kind: StartGameKind): void;
  /** Restarts the game from its initial state, reshuffled when `seed` is given. */
  restart(gameId: string, seed?: string): void;
  /**
   * Restarts the game and deals its first hand, unless `stillInGame` says
   * this viewer has left by then.
   */
  restartAndDeal(
    actor: TableActor,
    options: { seed?: string; stillInGame: () => boolean }
  ): void;
}

const START_GAME = "start-game";

function isAutomatedSeat({ view, seatId }: TableActor): boolean {
  const seat = view.seats?.find((s) => s.seatId === seatId);
  return !!seat && seat.bot;
}

export function createTableIntents(ports: TableIntentPorts): TableIntents {
  const { connection, presenter } = ports;
  const send = (intent: ClientIntent) => connection.send("game:intent", intent);

  const waitsForTurn = (actor: TableActor): boolean => {
    const { currentPlayer } = actor.view;
    if (!currentPlayer || currentPlayer === actor.seatId) {
      return false;
    }
    ports.refuse(t("It's not your turn"));
    return true;
  };

  const movesCard = (
    intent: ClientIntent,
    fromPileId: string,
    cardId: number
  ) =>
    intent.type === "move" &&
    intent.fromPileId === fromPileId &&
    (intent.cardId === cardId || intent.cardIds?.includes(cardId) === true);

  const legalMove = (actor: TableActor, move: CardMove) =>
    actor.view.legalIntents?.find(
      (intent): intent is MoveIntent =>
        movesCard(intent, move.fromPileId, move.cardId) &&
        intent.type === "move" &&
        intent.toPileId === move.toPileId
    );

  const sendStartGame = (actor: TableActor) =>
    send({
      type: "action",
      gameId: actor.view.gameId,
      playerId: actor.seatId,
      action: START_GAME,
    });

  const restart = (gameId: string, seed?: string) => {
    if (seed === undefined) {
      connection.send("game:reset", gameId);
    } else {
      connection.send("game:reset-seed", { gameId, seed });
    }
  };

  return {
    legalMove,

    canMoveCard(actor, fromPileId, cardId) {
      return (actor.view.legalIntents ?? []).some((intent) =>
        movesCard(intent, fromPileId, cardId)
      );
    },

    moveCard(actor, move, gesture) {
      if (isAutomatedSeat(actor) || waitsForTurn(actor)) return;
      const { gameId } = actor.view;
      const matching = legalMove(actor, move);
      if (gesture === "drag") {
        presenter.applyOptimisticMove(
          { gameId, playerId: actor.seatId, ...move },
          matching?.cardIds ?? [move.cardId]
        );
      }
      send(
        matching ?? {
          type: "move",
          gameId,
          playerId: actor.seatId,
          ...move,
        }
      );
      ports.setEvaluating(true);
    },

    reorderCard(actor, { pileId, cardId, fromIndex, toIndex }) {
      if (fromIndex === toIndex) return;
      if (isAutomatedSeat(actor) || waitsForTurn(actor)) return;
      presenter.applyOptimisticReorder(pileId, fromIndex, toIndex);
      send({
        type: "move",
        gameId: actor.view.gameId,
        playerId: actor.seatId,
        fromPileId: pileId,
        toPileId: pileId,
        cardId,
        targetIndex: toIndex,
      });
      ports.setEvaluating(true);
    },

    pressAction(actor, actionId) {
      if (isAutomatedSeat(actor)) return false;
      const { legalIntents } = actor.view;
      const matching = legalIntents?.find(
        (intent) => intent.type === "action" && intent.action === actionId
      );
      if (legalIntents && !matching) {
        ports.refuse(t("This action is not available right now."));
        return false;
      }
      send(
        matching ?? {
          type: "action",
          gameId: actor.view.gameId,
          playerId: actor.seatId,
          action: actionId,
        }
      );
      return true;
    },

    startDeal(actor, kind) {
      presenter.markStartGamePending(kind);
      sendStartGame(actor);
    },

    restart,

    restartAndDeal(actor, { seed, stillInGame }) {
      restart(actor.view.gameId, seed);
      presenter.startAfterRestart(() => {
        if (stillInGame()) sendStartGame(actor);
      });
    },
  };
}
