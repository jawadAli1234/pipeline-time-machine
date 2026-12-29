# Pipeline Time Machine

**Your pipeline was €667k three months ago. Today it's €656k. So nothing happened?**

A Power Apps component framework (PCF) control for Dynamics 365 Sales. It replays how your opportunities changed and shows where the money went.

![Three months of a sales pipeline replayed on a board](media/demo.gif)

[Watch the full video (40 seconds)](media/pipeline-time-machine.mp4)

All deals in the pictures and the video are made up.

## What it does

- **Replays the pipeline.** Press Play, or drag the timeline to any day. Deals move between stages, grow, shrink, get won or get lost, and a caption names each change.
- **Shows where the money went.** Compare two dates: won, lost, smaller, bigger and new deals. The parts always add up. Click a row to see its deals.
- **Tells the story of a deal.** Click a card to see its value over time, and what changed, when and by whom.
- **Says what it doesn't know.** If changes were only recorded from a certain day, the timeline shows the unknown part as striped and says why.
- **Only reads.** It never changes a record and sends nothing outside your environment.

| Where the money went | The story of one deal |
|---|---|
| ![Bars from the open total then to the open total today](media/money.png) | ![Panel with the value, stage and closing date of one deal](media/deal-story.png) |

![The board with the timeline and the money section below](media/board.png)

English and German. Different currencies are converted to the base currency at today's rate.

## Before you start

The control reads the change history that Dataverse records itself:

1. **Auditing must be on** for the environment and for the Opportunity table. History starts on the day you switch it on. Before that, only the dates when deals were created and closed are known.
2. **Users need the privilege View Audit History.** Check your security roles. In our test environment, Sales Manager had it and Salesperson didn't.

Auditing uses log storage in your environment.

## Installation

### Option A: install the managed solution

1. Download `PipelineTimeMachine_0_2_2_managed.zip` from [Releases](../../releases).
2. In [make.powerapps.com](https://make.powerapps.com), choose your environment, then **Solutions > Import solution**, and select the file.
3. Add the control to a view, as described below.

This installer is an early version. Try it in a test environment first.

### Option B: build it yourself

You need Node.js, the .NET SDK and the [Power Platform CLI](https://learn.microsoft.com/power-platform/developer/cli/introduction).

1. Create an empty project in a new folder:

   ```
   pac pcf init --namespace CRMKitLab --name PipelineTimeMachine --template dataset --run-npm-install
   ```

2. Replace its `PipelineTimeMachine` folder with the one from this repository.
3. Build it and push it to your environment:

   ```
   npm run build
   pac auth create --environment https://yourorg.crm.dynamics.com
   pac pcf push --publisher-prefix yourprefix
   ```

`pac pcf push` publishes all customizations in the environment, so use a development environment.

### Add the control to a view

1. In [make.powerapps.com](https://make.powerapps.com), open **Tables > Opportunity > Views** and create a new view, for example "Pipeline Time Machine".
2. In the view, choose **Components > Add a component > Pipeline Time Machine**.
3. Save and publish, then open the view in your sales app.

The optional setting **Months to show at first** accepts 1, 3, 6 or 12. The default is 3.

## Good to know

- It works on the Opportunity table only.
- It uses the view only as its place in the app. The view's own filter doesn't apply. Users choose the period and the owner in the control.
- It loads the 500 largest deals and says so when there are more.
- The owner filter uses today's owner of each deal.
- Deleted deals can't be shown.
- If auditing was switched off for a while, changes from that time are missing.
- Stages come from the column Pipeline Phase (`stepname`), which the business process flow fills in.

## How it works

It starts with today's opportunities and undoes the recorded changes one by one, newest first, until it reaches the chosen day. `history.ts` does this without any Dynamics code. `dataverse.ts` loads the data and `view.ts` draws it.

## Tests

```
npm install
npm run test:unit
npx playwright install chromium
npm run build
npm run test:integration
```

The unit tests check the logic. The integration tests create random pipelines with a known past, rebuild that past and compare the two. They also run the whole control in a browser against a simulated Dataverse.

It has also been tried in a Dynamics 365 sandbox with an administrator account, installed as an unmanaged solution. Not tested yet in a real environment: the managed installer, changes of owner and a Sales Manager login.

## Status

Version 0.2.2, an early version. Please try it in a test environment first. Bug reports and ideas are welcome under [Issues](../../issues).

## Related

- [Pipeline Kanban](https://github.com/jawadAli1234/pipeline-kanban): a Kanban board for any view, grouped by a choice column
- [BPF Pipeline Kanban](https://github.com/jawadAli1234/BpfPipelineKanban-release): a Kanban board that follows a business process flow

## License

[MIT](LICENSE)
