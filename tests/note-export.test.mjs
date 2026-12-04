import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/ai-sidebar.svelte', import.meta.url), 'utf8')
    .match(/<script lang="ts">([\s\S]*?)<\/script>/)[1];
const ast = ts.createSourceFile('sidebar.ts', source, ts.ScriptTarget.Latest, true);
const functions = ['getMessageText', 'getActualMessageContent', 'confirmSaveToNote'];
const compiled = ts.transpileModule(ast.statements
    .filter(node => ts.isFunctionDeclaration(node) && functions.includes(node.name.text))
    .map(node => node.getText(ast)).join('\n'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function exportNote(message, saveMessageIndex = null) {
    const documents = [];
    const context = {
        messages: [{ role: 'user', content: 'Question' }, { role: 'assistant', ...message }],
        saveNotebookId: 'notebook', savePath: '/', saveDocumentName: 'Chat', saveMessageIndex,
        openAfterSave: false, settings: {}, plugin: { saveSettings: async () => {} },
        toRelativePath: path => path, i18n: key => key + '\n\n',
        tf: (key, value) => key + ': ' + value + '\n\n',
        createDocWithMd: async (...args) => documents.push(args),
        pushMsg: () => {}, closeSaveToNoteDialog: () => {},
        pushErrMsg: msg => assert.fail(msg),
    };
    vm.runInNewContext(compiled, context);
    await context.confirmSaveToNote();
    assert.equal(documents.length, 1);
    assert.deepEqual(documents[0].slice(0, 2), ['notebook', '/Chat']);
    return documents[0][2];
}

const answerCount = (markdown, answer) => markdown.split(answer).length - 1;

test('whole chat export includes the default multi-model reply only in its model section', async () => {
    const markdown = await exportNote({
        content: 'Fallback', multiModelResponses: [
            { modelName: 'Model A', content: [{ type: 'text', text: 'Alpha reply' }] },
            { modelName: 'Model B', content: 'Beta reply' },
        ],
    });
    assert.match(markdown, /## User\n\nQuestion/);
    assert.match(markdown, /#### Model A\n\nAlpha reply/);
    assert.equal(answerCount(markdown, 'Alpha reply'), 1);
    assert.equal(answerCount(markdown, 'Beta reply'), 1);
});

test('selected-message export includes the selected model reply once and preserves its label', async () => {
    const markdown = await exportNote({
        content: 'Beta reply', multiModelResponses: [
            { modelName: 'Model A', content: 'Alpha reply' },
            { modelName: 'Model B', content: 'Beta reply', isSelected: true },
        ],
    }, 1);
    assert.doesNotMatch(markdown, /Question/);
    assert.match(markdown, /#### Model B ✅\n\nBeta reply/);
    assert.equal(answerCount(markdown, 'Beta reply'), 1);
});

test('a distinct final reply and ordinary single-model text are still exported', async () => {
    const final = await exportNote({
        content: 'Fallback', finalReply: 'Distinct final reply',
        multiModelResponses: [{ modelName: 'Model A', content: 'Alpha reply' }],
    });
    assert.match(final, /## AI\n\nDistinct final reply/);
    assert.equal(answerCount(final, 'Alpha reply'), 1);
    const single = await exportNote({ content: 'Single reply' });
    assert.match(single, /## AI\n\nSingle reply/);
});
