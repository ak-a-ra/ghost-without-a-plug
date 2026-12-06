with open("src/server/openaiService.branches.test.ts", "a") as f:
    f.write('''    const sse = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"inspect_coun','
''')
print("g3 partial")
