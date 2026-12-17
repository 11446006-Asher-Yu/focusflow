mergeInto(LibraryManager.library, {
    FocusFlow_EmbedMap: function () {
        var name = document.body.dataset.embed;
        return name === 'studio' ? 2 : name === 'campus' ? 1 : 0;
    },
    FocusFlow_EmbedReady: function () {
        window.parent.postMessage({type: 'focusflow-world', kind: 'ready', map: document.body.dataset.embed}, window.location.origin);
    },
    FocusFlow_SendEvent: function (json) {
        window.parent.postMessage(JSON.parse(UTF8ToString(json)), window.location.origin);
    }
});
